// The hook's follower runs against the real stores and a stub bridge: what reaches `voice.speak` and `voice.stopSpeaking` is the contract.
// Bridge calls go through one promise chain, so tests wait for it to drain (`settle`) before asserting what was sent.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useSessionsStore } from '@/state/sessions-store'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import { useTranscriptStore } from '@/state/transcript-store'
import { useVoiceStore } from '@/state/voice-store'
import type { TranscriptItem } from '../../../shared/model'
import { startSpokenReplies } from './useSpokenReplies'

const ok = { ok: true as const, value: undefined }
const PERSONAL = 'p1'
const PROJECT = 'w1'

let speak: Mock
let stopSpeaking: Mock
let dispose: () => void

const sessionRows = (overrides: Record<string, unknown> = {}, personalId = PERSONAL) =>
  [
    { id: personalId, kind: 'personal', archivedAt: null, status: 'working', ...overrides },
    { id: PROJECT, kind: 'project', archivedAt: null, status: 'working' }
  ] as never

const setEnabled = (voiceRepliesEnabled: boolean) => useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceRepliesEnabled } })
const upsert = (sessionId: string, item: TranscriptItem) => useTranscriptStore.getState().applyOps(sessionId, [{ op: 'upsert', item }])
const reply = (sessionId: string, id: string, text: string, streaming = true) => upsert(sessionId, { kind: 'assistant-text', id, text, streaming })
const spoken = (): string[] => speak.mock.calls.map((call) => call[3] as string)
/** Every mocked bridge call resolves at once, so a run of microtask turns lets the whole chain drain. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 25; turn += 1) await Promise.resolve()
}

const deferred = () => {
  let resolve: (value: typeof ok) => void = () => undefined
  const promise = new Promise<typeof ok>((done) => (resolve = done))
  return { promise, resolve }
}

beforeEach(() => {
  speak = vi.fn(async () => ok)
  stopSpeaking = vi.fn(async () => ok)
  vi.stubGlobal('window', { refract: { voice: { speak, stopSpeaking } } })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  useVoiceStore.setState({ available: true, speakError: null, stopRequests: 0, replyCapped: null, speaking: null, lastError: null })
  useSessionsStore.setState({ sessions: sessionRows() })
  useTranscriptStore.setState({ bySession: {} })
  useTranscriptStore.getState().reset(PERSONAL, [])
  useTranscriptStore.getState().reset(PROJECT, [])
  setEnabled(true)
  dispose = startSpokenReplies()
})

afterEach(() => {
  dispose()
  vi.unstubAllGlobals()
})

describe('useSpokenReplies', () => {
  it('Given a growing reply, Then each finished sentence is sent once, in order, under generation:item', async () => {
    const generation = useTranscriptStore.getState().bySession[PERSONAL]?.generation
    reply(PERSONAL, 'a1', 'First one.')
    reply(PERSONAL, 'a1', 'First one. Second one. Thi')
    reply(PERSONAL, 'a1', 'First one. Second one. Thi')
    await settle()
    expect(spoken()).toEqual(['First one.', 'Second one.'])
    expect(speak.mock.calls.map((call) => [call[0], call[1], call[2]])).toEqual([
      [PERSONAL, `${generation}:a1`, 0],
      [PERSONAL, `${generation}:a1`, 1]
    ])
  })

  it('Given a re-render with no text change, Then nothing more is sent', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    await settle()
    const calls = speak.mock.calls.length
    useVoiceStore.setState({ lastError: null })
    useSessionsStore.setState({ sessions: sessionRows() })
    upsert(PERSONAL, { kind: 'notice', id: 'n1', level: 'info', text: 'Compacting.' })
    await settle()
    expect(speak.mock.calls).toHaveLength(calls)
  })

  it('Given the reply stops streaming, Then its unterminated tail is sent', async () => {
    reply(PERSONAL, 'a1', 'One. Tail words')
    reply(PERSONAL, 'a1', 'One. Tail words', false)
    await settle()
    expect(spoken()).toEqual(['One.', 'Tail words'])
  })

  it('Given text on screen when the toggle turns on, Then it is not spoken but later sentences are', async () => {
    dispose()
    setEnabled(false)
    reply(PERSONAL, 'old', 'Finished before.', false)
    reply(PERSONAL, 'a1', 'Already here. Half')
    dispose = startSpokenReplies()
    setEnabled(true)
    reply(PERSONAL, 'a1', 'Already here. Half done. Next one. Tail')
    await settle()
    expect(spoken()).toEqual(['Half done.', 'Next one.'])
  })

  it('Given a history reset, Then the loaded replies are silent and the next reply is spoken', async () => {
    useTranscriptStore.getState().reset(PERSONAL, [{ kind: 'assistant-text', id: 'h1', text: 'Old. Older. Oldest', streaming: true }])
    reply(PERSONAL, 'h1', 'Old. Older. Oldest', true)
    await settle()
    expect(speak).not.toHaveBeenCalled()
    reply(PERSONAL, 'a2', 'Fresh one. x')
    await settle()
    expect(spoken()).toEqual(['Fresh one.'])
  })

  it('Given a reset while a reply is streaming, When the same reply keeps growing, Then sentences already sent are not sent again', async () => {
    reply(PERSONAL, 'a1', 'One. Two. x')
    await settle()
    useTranscriptStore.getState().reset(PERSONAL, [{ kind: 'assistant-text', id: 'a1', text: 'One. Two. x', streaming: true }])
    reply(PERSONAL, 'a1', 'One. Two. Three. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Two.', 'Three.'])
  })

  it('Given the Personal Agent and a project Session both streaming, Then only the Personal Agent is sent', async () => {
    reply(PROJECT, 'w-a1', 'Project words. x')
    reply(PERSONAL, 'a1', 'Personal words. x')
    reply(PROJECT, 'w-a1', 'Project words. More. x')
    await settle()
    expect(spoken()).toEqual(['Personal words.'])
  })

  it('Given thinking, tool and notice items, Then nothing is sent', async () => {
    upsert(PERSONAL, { kind: 'thinking', id: 't1', text: 'Considering this. Deeply. ', streaming: true })
    upsert(PERSONAL, { kind: 'tool', id: 'x1', toolCallId: 'c', tool: 'read', target: 'a. b. ', status: 'done', args: {} })
    upsert(PERSONAL, { kind: 'notice', id: 'n1', level: 'warning', text: 'Careful. Now. ' })
    await settle()
    expect(speak).not.toHaveBeenCalled()
  })

  it('Given a reply past the cap, Then speech ends after the crossing sentence and the store reports the cap once', async () => {
    const sentence = `${'a'.repeat(499)}.`
    reply(PERSONAL, 'a1', `${Array.from({ length: 6 }, () => sentence).join(' ')} `)
    await settle()
    expect(speak).toHaveBeenCalledTimes(3)
    const capped = useVoiceStore.getState().replyCapped
    expect(capped?.sessionId).toBe(PERSONAL)
    reply(PERSONAL, 'a1', `${Array.from({ length: 8 }, () => sentence).join(' ')} `)
    await settle()
    expect(speak).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['a new user message', { kind: 'user', id: 'u1', text: 'next', at: 1 }],
    ['a turn error', { kind: 'turn-error', id: 'e1', text: 'failed' }]
  ] as Array<[string, TranscriptItem]>)('Given %s mid-reply, Then one stopSpeaking goes out, the rest is silent and the next reply is spoken', async (_name, item) => {
    reply(PERSONAL, 'a1', 'One. Two')
    upsert(PERSONAL, item)
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    await settle()
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
    reply(PERSONAL, 'a2', 'Fresh. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Fresh.'])
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
  })

  it('Given the Session stops mid-reply, Then speech stops once', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    useSessionsStore.setState({ sessions: sessionRows({ status: 'stopped' }) })
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    await settle()
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
  })

  it('Given the Session is archived mid-reply, Then speech stops and later replies are not followed', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    useSessionsStore.setState({ sessions: sessionRows({ archivedAt: '2026-01-01T00:00:00Z' }) })
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    await settle()
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
  })

  it('Given the Personal Agent changes mid-reply, Then speech stops once and the new Session is followed from what is on screen', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    useTranscriptStore.getState().reset('p2', [{ kind: 'assistant-text', id: 'b1', text: 'Backlog one. Backlog two. x', streaming: true }])
    useSessionsStore.setState({ sessions: sessionRows({}, 'p2') })
    await settle()
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
    reply('p2', 'b1', 'Backlog one. Backlog two. Fresh. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Fresh.'])
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
  })

  it('Given the toggle turns off mid-reply, Then speech stops and nothing more is sent', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    setEnabled(false)
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    await settle()
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
  })

  it('Given voice is unavailable, Then no reply is sent', async () => {
    useVoiceStore.setState({ available: false })
    reply(PERSONAL, 'a1', 'One. Two. ')
    await settle()
    expect(speak).not.toHaveBeenCalled()
  })

  it('Given a stop from the voice store, Then the reply goes silent without a second stop request', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    await useVoiceStore.getState().stopSpeaking()
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    await settle()
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
    reply(PERSONAL, 'a2', 'Fresh. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Fresh.'])
  })

  it('Given a speech error for the reply, Then it is silenced once and the next reply is spoken', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    await settle()
    const replyId = speak.mock.calls[0]?.[1] as string
    useVoiceStore.getState().applySpeakError({ sessionId: PERSONAL, replyId, code: 'tts_model_missing', message: 'gone' } as never)
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    await settle()
    expect(spoken()).toEqual(['One.'])
    expect(stopSpeaking).not.toHaveBeenCalled()
    reply(PERSONAL, 'a2', 'Fresh. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Fresh.'])
  })

  it('Given the bridge refuses a sentence, Then the rest of that reply is not sent', async () => {
    speak.mockImplementation(async () => ({ ok: false, error: { code: 'busy', message: 'later' } }))
    reply(PERSONAL, 'a1', 'One. x')
    await vi.waitFor(() => expect(useVoiceStore.getState().speakError?.code).toBe('busy'))
    reply(PERSONAL, 'a1', 'One. Two. Three. x')
    await settle()
    expect(spoken()).toEqual(['One.'])
  })

  it('Given sentences in flight, Then at most two are outstanding and they are sent in order', async () => {
    const first = deferred()
    const second = deferred()
    speak.mockImplementationOnce(() => first.promise)
    speak.mockImplementationOnce(() => second.promise)
    reply(PERSONAL, 'a1', 'One. Two. Three. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Two.'])
    second.resolve(ok)
    await vi.waitFor(() => expect(spoken()).toEqual(['One.', 'Two.', 'Three.']))
    first.resolve(ok)
  })

  it('Given a sentence still in flight, When the developer stops, Then stopSpeaking lands after it and nothing is sent after the stop', async () => {
    const order: string[] = []
    const gate = deferred()
    speak.mockImplementationOnce(async (_session: string, _reply: string, _index: number, text: string) => {
      order.push(`speak:${text}`)
      return gate.promise
    })
    speak.mockImplementation(async (_session: string, _reply: string, _index: number, text: string) => {
      order.push(`speak:${text}`)
      return ok
    })
    stopSpeaking.mockImplementation(async () => {
      order.push('stop')
      return ok
    })
    reply(PERSONAL, 'a1', 'One. Two. x')
    upsert(PERSONAL, { kind: 'user', id: 'u1', text: 'next', at: 1 })
    reply(PERSONAL, 'a1', 'One. Two. Three. x')
    await settle()
    expect(order).toEqual(['speak:One.', 'speak:Two.'])
    gate.resolve(ok)
    await vi.waitFor(() => expect(order).toContain('stop'))
    await settle()
    expect(order).toEqual(['speak:One.', 'speak:Two.', 'stop'])
  })

  it('Given an own stop queued behind a sentence in flight, When the developer stops the next reply, Then that stop is honoured once and the reply after the own stop runs is spoken', async () => {
    const gate = deferred()
    speak.mockImplementationOnce(() => gate.promise)
    reply(PERSONAL, 'a1', 'One. Two. x')
    upsert(PERSONAL, { kind: 'user', id: 'u1', text: 'next', at: 1 })
    reply(PERSONAL, 'a2', 'Fresh. x')
    await settle()
    expect(stopSpeaking).not.toHaveBeenCalled()
    await useVoiceStore.getState().stopSpeaking()
    reply(PERSONAL, 'a2', 'Fresh. More. x')
    gate.resolve(ok)
    await vi.waitFor(() => expect(stopSpeaking).toHaveBeenCalledTimes(2))
    await settle()
    expect(spoken()).toEqual(['One.', 'Two.', 'Fresh.'])
    reply(PERSONAL, 'a3', 'Later. x')
    await settle()
    expect(spoken()).toEqual(['One.', 'Two.', 'Fresh.', 'Later.'])
    expect(stopSpeaking).toHaveBeenCalledTimes(2)
  })
})
