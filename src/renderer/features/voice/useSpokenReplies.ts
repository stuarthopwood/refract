import { useEffect } from 'react'
import { useSessionsStore } from '@/state/sessions-store'
import { useSettingsStore } from '@/state/settings-store'
import { EMPTY_TRANSCRIPT, useTranscriptStore } from '@/state/transcript-store'
import { useVoiceStore } from '@/state/voice-store'
import type { SessionStatus, TranscriptItem } from '../../../shared/model'
import { SPEECH_IDLE, speechReduce, type SpeechEvent, type SpeechState } from './replySpeech'

/** What was seen of one transcript item: text only matters for replies, which are spoken as they grow. */
interface ItemMemo {
  text: string
  finished: boolean
}

interface Tracked {
  sessionId: string
  generation: number
  status: SessionStatus
  items: readonly TranscriptItem[]
  seen: Map<string, ItemMemo | null>
}

const replyIdOf = (generation: number, itemId: string): string => `${generation}:${itemId}`

/** Speaks the Personal Agent's replies as they stream; returns the disposer. Project Sessions are never followed. */
export function startSpokenReplies(): () => void {
  let speech: SpeechState = SPEECH_IDLE
  let tracked: Tracked | null = null
  let lastStopRequests = useVoiceStore.getState().stopRequests
  let lastSpeakError = useVoiceStore.getState().speakError
  let running = false
  let again = false
  // The store counts every `stopSpeaking`, this hook's own included, and the chain delays them past later events: they are not the developer's stops.
  let ownStops = 0

  // Every bridge call goes through one chain: sentences reach the backend in order, and a stop lands after the sends before it.
  // An idle chain runs the call at once, so the first sentence is not delayed by a tick.
  let tail: Promise<unknown> = Promise.resolve()
  let inFlight = 0
  function enqueue(call: () => Promise<unknown>): void {
    const started = inFlight === 0 ? call() : tail.then(call)
    inFlight += 1
    tail = started
      .catch(() => undefined)
      .finally(() => {
        inFlight -= 1
      })
  }

  function dispatch(event: SpeechEvent, sessionId: string | null): void {
    const step = speechReduce(speech, event)
    // Stored before the effects run: an effect can write a store that re-enters `sync`.
    speech = step.state
    const voice = useVoiceStore.getState()
    for (const effect of step.effects) {
      if (effect.type === 'stopSpeaking') {
        ownStops += 1
        enqueue(() => voice.stopSpeaking())
      } else if (sessionId === null) continue
      else if (effect.type === 'speak') enqueue(() => voice.speak(sessionId, effect.replyId, effect.index, effect.text))
      else voice.markReplyCapped(sessionId, effect.replyId)
    }
  }

  // A history load, a reload or the toggle turning on: what is already there is skipped, a reply still streaming is watermarked.
  function baseline(sessionId: string, generation: number, status: SessionStatus, items: readonly TranscriptItem[]): void {
    const seen = new Map<string, ItemMemo | null>()
    tracked = { sessionId, generation, status, items, seen }
    for (const item of items) {
      if (item.kind !== 'assistant-text') {
        seen.set(item.id, null)
        continue
      }
      seen.set(item.id, { text: item.text, finished: !item.streaming })
      if (item.streaming) dispatch({ type: 'watermark', replyId: replyIdOf(generation, item.id), text: item.text }, sessionId)
    }
  }

  function follow(current: Tracked, items: readonly TranscriptItem[]): void {
    current.items = items
    for (const item of items) {
      const prior = current.seen.get(item.id)
      if (prior === undefined && (item.kind === 'user' || item.kind === 'turn-error')) dispatch({ type: 'stop', external: false }, current.sessionId)
      if (item.kind !== 'assistant-text') {
        if (prior === undefined) current.seen.set(item.id, null)
        continue
      }
      if (prior?.finished) continue
      const replyId = replyIdOf(current.generation, item.id)
      current.seen.set(item.id, { text: item.text, finished: !item.streaming })
      if (!item.streaming) dispatch({ type: 'finished', replyId, text: item.text }, current.sessionId)
      else if (prior?.text !== item.text) dispatch({ type: 'textGrew', replyId, text: item.text }, current.sessionId)
    }
  }

  function step(): void {
    const voice = useVoiceStore.getState()
    if (voice.stopRequests !== lastStopRequests) {
      const requested = voice.stopRequests - lastStopRequests
      lastStopRequests = voice.stopRequests
      const own = Math.min(requested, ownStops)
      ownStops -= own
      if (requested > own) dispatch({ type: 'stop', external: true }, tracked?.sessionId ?? null)
    }
    if (voice.speakError !== lastSpeakError) {
      lastSpeakError = voice.speakError
      if (voice.speakError) dispatch({ type: 'error', replyId: voice.speakError.replyId }, tracked?.sessionId ?? null)
    }

    const session = useSessionsStore.getState().sessions.find((candidate) => candidate.kind === 'personal' && !candidate.archivedAt)
    const active = voice.available && useSettingsStore.getState().settings.voiceRepliesEnabled === true && session !== undefined
    if (!active) {
      if (tracked) dispatch({ type: 'stop', external: false }, tracked.sessionId)
      tracked = null
      return
    }
    if (tracked && tracked.sessionId !== session.id) {
      dispatch({ type: 'stop', external: false }, tracked.sessionId)
      tracked = null
    }
    const transcript = useTranscriptStore.getState().bySession[session.id] ?? EMPTY_TRANSCRIPT
    if (!tracked || tracked.generation !== transcript.generation) {
      baseline(session.id, transcript.generation, session.status, transcript.items)
      return
    }
    if (session.status === 'stopped' && tracked.status !== 'stopped') dispatch({ type: 'stop', external: false }, tracked.sessionId)
    tracked.status = session.status
    if (tracked.items !== transcript.items) follow(tracked, transcript.items)
  }

  // A write made by an effect lands here again mid-pass; it is folded into one more pass instead of nesting.
  function sync(): void {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        step()
      } while (again)
    } finally {
      running = false
    }
  }

  sync()
  const stops = [
    useTranscriptStore.subscribe(sync),
    useSessionsStore.subscribe(sync),
    useSettingsStore.subscribe(sync),
    useVoiceStore.subscribe(sync)
  ]
  return () => stops.forEach((stop) => stop())
}

/** Mounted once in the app shell. */
export function useSpokenReplies(): void {
  useEffect(() => startSpokenReplies(), [])
}
