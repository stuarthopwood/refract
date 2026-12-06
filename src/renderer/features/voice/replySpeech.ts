import { MAX_SENTENCE_CHARS, takeSentences, type TakenSentences } from './sentences'
import { toSpeakable } from './toSpeakable'

/** Speech ends after the sentence that crosses this many speakable characters; the rest stays on screen. */
export const MAX_SPOKEN_CHARS = 1500

/** Only the newest reply is tracked: a new reply id replaces it, so nothing grows with the length of a conversation. */
export interface SpeechState {
  replyId: string | null
  /** Sentences already sent or skipped, so each is sent once and in order. */
  sent: number
  chars: number
  /** Set by a stop or an error; the rest of this reply is never sent. */
  silenced: boolean
  capped: boolean
  /** The text the sentences were last taken from, so a chunk that cannot finish a sentence skips the parse. */
  parsed: string
  /** Speakable characters of the unfinished tail left by that parse. */
  restChars: number
}

export const SPEECH_IDLE: SpeechState = { replyId: null, sent: 0, chars: 0, silenced: false, capped: false, parsed: '', restChars: 0 }

export type SpeechEvent =
  | { type: 'textGrew'; replyId: string; text: string }
  /** The reply stopped streaming, so its unterminated tail is a sentence too. */
  | { type: 'finished'; replyId: string; text: string }
  /** Text that was already on screen when speech started to listen: skipped, never spoken. */
  | { type: 'watermark'; replyId: string; text: string }
  /** `external` is a stop the voice store already sent (the button, the palette, push-to-talk). */
  | { type: 'stop'; external: boolean }
  | { type: 'error'; replyId: string }

export type SpeechEffect =
  | { type: 'speak'; replyId: string; index: number; text: string }
  | { type: 'stopSpeaking' }
  | { type: 'capReached'; replyId: string }

export interface SpeechStep {
  state: SpeechState
  effects: SpeechEffect[]
}

const freshFor = (replyId: string): SpeechState => ({ ...SPEECH_IDLE, replyId })

function takenOf(text: string, final: boolean): TakenSentences {
  return takeSentences(toSpeakable(text, final), final)
}

// Growth that cannot finish a sentence: words and spaces only, onto text that does not end on a boundary still waiting for its whitespace.
const PLAIN_GROWTH = /^[\p{L}\p{N} ,'\u2019]*$/u
const OPEN_BOUNDARY_END = /[.!?"')\]\u2019\u201d\s]$/

// A streamed reply grows a few characters at a time, and re-reducing all of it per chunk is quadratic; a chunk that adds no
// boundary and leaves the unfinished tail under the length cap yields no new sentence, so the parse is skipped.
function growsWithoutNewSentence(state: SpeechState, text: string): boolean {
  const { parsed } = state
  if (parsed === '' || !text.startsWith(parsed) || OPEN_BOUNDARY_END.test(parsed)) return false
  return PLAIN_GROWTH.test(text.slice(parsed.length)) && state.restChars + (text.length - parsed.length) < MAX_SENTENCE_CHARS
}

function speakNew(state: SpeechState, text: string, final: boolean): SpeechStep {
  if (state.silenced || state.capped || state.replyId === null) return { state, effects: [] }
  if (!final && growsWithoutNewSentence(state, text)) {
    return { state: { ...state, parsed: text, restChars: state.restChars + (text.length - state.parsed.length) }, effects: [] }
  }
  const effects: SpeechEffect[] = []
  const taken = takenOf(text, final)
  // Index-based, not offset-based: reduction can reshape earlier text as it grows, and a sentence is never sent twice.
  let { sent, chars } = state
  let capped: boolean = state.capped
  for (const sentence of taken.sentences.slice(sent)) {
    effects.push({ type: 'speak', replyId: state.replyId, index: sent, text: sentence })
    sent += 1
    chars += sentence.length
    if (chars >= MAX_SPOKEN_CHARS) {
      capped = true
      effects.push({ type: 'capReached', replyId: state.replyId })
      break
    }
  }
  return { state: { ...state, sent, chars, capped, parsed: text, restChars: taken.rest.length }, effects }
}

/** Decides which sentences of the Personal Agent's reply go to the speech backend. Pure: the hook owns timing and the bridge. */
export function speechReduce(state: SpeechState, event: SpeechEvent): SpeechStep {
  switch (event.type) {
    case 'textGrew':
    case 'finished': {
      const current = state.replyId === event.replyId ? state : freshFor(event.replyId)
      return speakNew(current, event.text, event.type === 'finished')
    }
    case 'watermark': {
      const { sentences: skipped, rest } = takenOf(event.text, false)
      const chars = skipped.reduce((sum, sentence) => sum + sentence.length, 0)
      return { state: { ...freshFor(event.replyId), sent: skipped.length, chars, capped: chars >= MAX_SPOKEN_CHARS, parsed: event.text, restChars: rest.length }, effects: [] }
    }
    case 'stop': {
      if (state.replyId === null || state.silenced) return { state, effects: [] }
      const effects: SpeechEffect[] = !event.external && state.sent > 0 ? [{ type: 'stopSpeaking' }] : []
      return { state: { ...state, silenced: true }, effects }
    }
    case 'error':
      return state.replyId === event.replyId ? { state: { ...state, silenced: true }, effects: [] } : { state, effects: [] }
  }
}
