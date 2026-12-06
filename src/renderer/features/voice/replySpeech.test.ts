import { describe, expect, it, vi } from 'vitest'
import { MAX_SPOKEN_CHARS, SPEECH_IDLE, speechReduce, type SpeechEffect, type SpeechEvent } from './replySpeech'
import type * as ToSpeakableModule from './toSpeakable'
import { toSpeakable } from './toSpeakable'

vi.mock('./toSpeakable', async (importOriginal) => {
  const actual = await importOriginal<typeof ToSpeakableModule>()
  return { ...actual, toSpeakable: vi.fn(actual.toSpeakable) }
})

function run(events: SpeechEvent[]) {
  let state = SPEECH_IDLE
  const effects: SpeechEffect[] = []
  for (const event of events) {
    const step = speechReduce(state, event)
    state = step.state
    effects.push(...step.effects)
  }
  return { state, effects }
}

const speaks = (effects: SpeechEffect[]) => effects.filter((effect) => effect.type === 'speak').map((effect) => (effect.type === 'speak' ? effect.text : ''))
const grew = (replyId: string, text: string): SpeechEvent => ({ type: 'textGrew', replyId, text })
const finished = (replyId: string, text: string): SpeechEvent => ({ type: 'finished', replyId, text })

describe('speechReduce', () => {
  it('Given a reply growing, When text arrives, Then one speak per finished sentence goes out in order, never twice', () => {
    const { effects } = run([grew('1:a', 'Hello there.'), grew('1:a', 'Hello there. How are'), grew('1:a', 'Hello there. How are you? Fine. Okay'), grew('1:a', 'Hello there. How are you? Fine. Okay')])
    expect(speaks(effects)).toEqual(['Hello there.', 'How are you?', 'Fine.'])
    expect(effects.map((effect) => (effect.type === 'speak' ? effect.index : -1))).toEqual([0, 1, 2])
  })

  it('Given an unterminated tail, When the reply finishes, Then the tail is spoken once', () => {
    const { effects } = run([grew('1:a', 'One. Two'), finished('1:a', 'One. Two'), finished('1:a', 'One. Two')])
    expect(speaks(effects)).toEqual(['One.', 'Two'])
  })

  it('Given a reply that is only code, When it finishes, Then nothing is spoken', () => {
    expect(run([finished('1:a', '```ts\nconst a = 1\n```')]).effects).toEqual([])
  })

  it('Given text already on screen, When it is watermarked, Then only sentences after it are spoken', () => {
    const { effects } = run([{ type: 'watermark', replyId: '1:a', text: 'Old one. Old two. Partial' }, grew('1:a', 'Old one. Old two. Partial words. New one. Tail')])
    expect(speaks(effects)).toEqual(['Partial words.', 'New one.'])
  })

  it('Given a reply past the cap, Then speech ends after the crossing sentence and the cap is reported once', () => {
    const sentence = `${'a'.repeat(499)}.`
    const text = Array.from({ length: 6 }, () => sentence).join(' ')
    const { effects, state } = run([grew('1:a', `${text} `), grew('1:a', `${text} ${sentence} `), finished('1:a', text)])
    expect(speaks(effects)).toHaveLength(3)
    expect(effects.filter((effect) => effect.type === 'capReached')).toEqual([{ type: 'capReached', replyId: '1:a' }])
    expect(state.capped).toBe(true)
  })

  it('Given text already past the cap on screen, When it is watermarked, Then nothing is spoken and the cap is not reported', () => {
    const sentence = `${'a'.repeat(499)}.`
    const onScreen = `${Array.from({ length: 4 }, () => sentence).join(' ')} `
    const { effects, state } = run([{ type: 'watermark', replyId: '1:a', text: onScreen }, grew('1:a', `${onScreen}${sentence} `), finished('1:a', `${onScreen}${sentence}`)])
    expect(effects).toEqual([])
    expect(state.capped).toBe(true)
  })

  it('Given a trailing bracket, When the reply finishes, Then it is spoken as written, but not while the reply may still grow', () => {
    expect(speaks(run([grew('1:a', 'Read array[0')]).effects)).toEqual([])
    expect(speaks(run([finished('1:a', 'Read array[0')]).effects)).toEqual(['Read array[0'])
  })

  it('Given a reply re-watermarked after a reset, When the same text grows, Then the sentences already sent are not sent again', () => {
    const { effects } = run([grew('1:a', 'One. Two. x'), { type: 'watermark', replyId: '2:a', text: 'One. Two. x' }, grew('2:a', 'One. Two. Three. x')])
    expect(speaks(effects)).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('Given sentences were sent, When the developer stops, Then one stopSpeaking goes out and the rest of that reply is silent', () => {
    const { effects } = run([grew('1:a', 'One. Two. x'), { type: 'stop', external: false }, { type: 'stop', external: false }, grew('1:a', 'One. Two. Three. x'), finished('1:a', 'One. Two. Three. Four')])
    expect(effects.filter((effect) => effect.type === 'stopSpeaking')).toHaveLength(1)
    expect(speaks(effects)).toEqual(['One.', 'Two.'])
  })

  it('Given a stop the voice store already sent, Then the reply is silenced without a second stop', () => {
    const { effects } = run([grew('1:a', 'One. x'), { type: 'stop', external: true }, grew('1:a', 'One. Two. x')])
    expect(effects.map((effect) => effect.type)).toEqual(['speak'])
  })

  it('Given nothing was sent, When a stop arrives, Then no stopSpeaking is sent', () => {
    expect(run([grew('1:a', 'Partial'), { type: 'stop', external: false }]).effects).toEqual([])
  })

  it('Given a silenced reply, When the next reply streams, Then it is spoken', () => {
    const { effects } = run([grew('1:a', 'One. x'), { type: 'stop', external: false }, grew('1:b', 'Next one. x')])
    expect(speaks(effects)).toEqual(['One.', 'Next one.'])
  })

  it('Given a speech error for a reply, Then the rest of it is silent but the next reply is not', () => {
    const { effects } = run([grew('1:a', 'One. x'), { type: 'error', replyId: '1:a' }, grew('1:a', 'One. Two. x'), { type: 'error', replyId: '1:zzz' }, grew('1:b', 'Next. x')])
    expect(speaks(effects)).toEqual(['One.', 'Next.'])
  })

  it('Given reduction reshapes earlier text as it grows, Then already sent sentences are not sent again', () => {
    const { effects } = run([grew('1:a', 'See [the docs](https://x.test) now. Then'), grew('1:a', 'See [the docs](https://x.test) now. Then go. More')])
    expect(speaks(effects)).toEqual(['See the docs now.', 'Then go.'])
  })

  it('Given chunks of plain words with no sentence boundary, Then the reply is not re-reduced, and a boundary or the finish still is', () => {
    const spy = vi.mocked(toSpeakable)
    spy.mockClear()
    const { effects } = run([grew('1:a', 'One. Two'), grew('1:a', 'One. Two and'), grew('1:a', 'One. Two and three'), grew('1:a', 'One. Two and three. Fo')])
    expect(spy).toHaveBeenCalledTimes(2)
    expect(speaks(effects)).toEqual(['One.', 'Two and three.'])
    expect(speaks(run([grew('1:a', 'One. Two'), grew('1:a', 'One. Two and'), finished('1:a', 'One. Two and')]).effects)).toEqual(['One.', 'Two and'])
  })

  it('Given a chunk that completes a sentence and starts the next, Then the sentence is spoken at once', () => {
    expect(speaks(run([grew('1:a', 'Hello there'), grew('1:a', 'Hello there.'), grew('1:a', 'Hello there. N')]).effects)).toEqual(['Hello there.'])
  })

  it('Given an unterminated run that crosses the sentence cap, Then it goes out in chunks as before', () => {
    const words = Array.from({ length: 200 }, () => 'word').join(' ')
    const chunks = Array.from({ length: 200 }, (_, i) => grew('1:a', words.slice(0, (i + 1) * 5)))
    expect(speaks(run(chunks).effects).length).toBeGreaterThan(0)
  })
})
