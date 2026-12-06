// The hook's follower runs against the real stores and a stub bridge: what reaches `voice.speak` and `voice.stopSpeaking` is the contract.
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

const sessionRows = (overrides: Record<string, unknown> = {}) =>
  [
    { id: PERSONAL, kind: 'personal', archivedAt: null, status: 'working', ...overrides },
    { id: PROJECT, kind: 'project', archivedAt: null, status: 'working' }
  ] as never

const setEnabled = (voiceRepliesEnabled: boolean) => useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceRepliesEnabled } })
const upsert = (sessionId: string, item: TranscriptItem) => useTranscriptStore.getState().applyOps(sessionId, [{ op: 'upsert', item }])
const reply = (sessionId: string, id: string, text: string, streaming = true) => upsert(sessionId, { kind: 'assistant-text', id, text, streaming })
const spoken = (): string[] => speak.mock.calls.map((call) => call[3] as string)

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
  it('Given a growing reply, Then each finished sentence is sent once, in order, under generation:item', () => {
    const generation = useTranscriptStore.getState().bySession[PERSONAL]?.generation
    reply(PERSONAL, 'a1', 'First one.')
    reply(PERSONAL, 'a1', 'First one. Second one. Thi')
    reply(PERSONAL, 'a1', 'First one. Second one. Thi')
    expect(spoken()).toEqual(['First one.', 'Second one.'])
    expect(speak.mock.calls.map((call) => [call[0], call[1], call[2]])).toEqual([
      [PERSONAL, `${generation}:a1`, 0],
      [PERSONAL, `${generation}:a1`, 1]
    ])
  })

  it('Given a re-render with no text change, Then nothing more is sent', () => {
    reply(PERSONAL, 'a1', 'One. Two')
    const calls = speak.mock.calls.length
    useVoiceStore.setState({ lastError: null })
    useSessionsStore.setState({ sessions: sessionRows() })
    upsert(PERSONAL, { kind: 'notice', id: 'n1', level: 'info', text: 'Compacting.' })
    expect(speak.mock.calls).toHaveLength(calls)
  })

  it('Given the reply stops streaming, Then its unterminated tail is sent', () => {
    reply(PERSONAL, 'a1', 'One. Tail words')
    reply(PERSONAL, 'a1', 'One. Tail words', false)
    expect(spoken()).toEqual(['One.', 'Tail words'])
  })

  it('Given text on screen when the toggle turns on, Then it is not spoken but later sentences are', () => {
    dispose()
    setEnabled(false)
    reply(PERSONAL, 'old', 'Finished before.', false)
    reply(PERSONAL, 'a1', 'Already here. Half')
    dispose = startSpokenReplies()
    setEnabled(true)
    reply(PERSONAL, 'a1', 'Already here. Half done. Next one. Tail')
    expect(spoken()).toEqual(['Half done.', 'Next one.'])
  })

  it('Given a history reset, Then the loaded replies are silent and the next reply is spoken', () => {
    useTranscriptStore.getState().reset(PERSONAL, [{ kind: 'assistant-text', id: 'h1', text: 'Old. Older. Oldest', streaming: true }])
    reply(PERSONAL, 'h1', 'Old. Older. Oldest', true)
    expect(speak).not.toHaveBeenCalled()
    reply(PERSONAL, 'a2', 'Fresh one. x')
    expect(spoken()).toEqual(['Fresh one.'])
  })

  it('Given the Personal Agent and a project Session both streaming, Then only the Personal Agent is sent', () => {
    reply(PROJECT, 'w-a1', 'Project words. x')
    reply(PERSONAL, 'a1', 'Personal words. x')
    reply(PROJECT, 'w-a1', 'Project words. More. x')
    expect(spoken()).toEqual(['Personal words.'])
  })

  it('Given thinking, tool and notice items, Then nothing is sent', () => {
    upsert(PERSONAL, { kind: 'thinking', id: 't1', text: 'Considering this. Deeply. ', streaming: true })
    upsert(PERSONAL, { kind: 'tool', id: 'x1', toolCallId: 'c', tool: 'read', target: 'a. b. ', status: 'done', args: {} })
    upsert(PERSONAL, { kind: 'notice', id: 'n1', level: 'warning', text: 'Careful. Now. ' })
    expect(speak).not.toHaveBeenCalled()
  })

  it('Given a reply past the cap, Then speech ends after the crossing sentence and the store reports the cap once', () => {
    const sentence = `${'a'.repeat(499)}.`
    reply(PERSONAL, 'a1', `${Array.from({ length: 6 }, () => sentence).join(' ')} `)
    expect(speak).toHaveBeenCalledTimes(3)
    const capped = useVoiceStore.getState().replyCapped
    expect(capped?.sessionId).toBe(PERSONAL)
    reply(PERSONAL, 'a1', `${Array.from({ length: 8 }, () => sentence).join(' ')} `)
    expect(speak).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['a new user message', { kind: 'user', id: 'u1', text: 'next', at: 1 }],
    ['a turn error', { kind: 'turn-error', id: 'e1', text: 'failed' }]
  ] as Array<[string, TranscriptItem]>)('Given %s mid-reply, Then one stopSpeaking goes out, the rest is silent and the next reply is spoken', (_name, item) => {
    reply(PERSONAL, 'a1', 'One. Two')
    upsert(PERSONAL, item)
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
    reply(PERSONAL, 'a2', 'Fresh. x')
    expect(spoken()).toEqual(['One.', 'Fresh.'])
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
  })

  it('Given the Session stops mid-reply, Then speech stops once', () => {
    reply(PERSONAL, 'a1', 'One. Two')
    useSessionsStore.setState({ sessions: sessionRows({ status: 'stopped' }) })
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
  })

  it('Given the Session is archived mid-reply, Then speech stops and later replies are not followed', () => {
    reply(PERSONAL, 'a1', 'One. Two')
    useSessionsStore.setState({ sessions: sessionRows({ archivedAt: '2026-01-01T00:00:00Z' }) })
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
  })

  it('Given the toggle turns off mid-reply, Then speech stops and nothing more is sent', () => {
    reply(PERSONAL, 'a1', 'One. Two')
    setEnabled(false)
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
  })

  it('Given voice is unavailable, Then no reply is sent', () => {
    useVoiceStore.setState({ available: false })
    reply(PERSONAL, 'a1', 'One. Two. ')
    expect(speak).not.toHaveBeenCalled()
  })

  it('Given a stop from the voice store, Then the reply goes silent without a second stop request', async () => {
    reply(PERSONAL, 'a1', 'One. Two')
    await useVoiceStore.getState().stopSpeaking()
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    expect(stopSpeaking).toHaveBeenCalledTimes(1)
    expect(spoken()).toEqual(['One.'])
    reply(PERSONAL, 'a2', 'Fresh. x')
    expect(spoken()).toEqual(['One.', 'Fresh.'])
  })

  it('Given a speech error for the reply, Then it is silenced once and the next reply is spoken', () => {
    reply(PERSONAL, 'a1', 'One. Two')
    const replyId = speak.mock.calls[0]?.[1] as string
    useVoiceStore.getState().applySpeakError({ sessionId: PERSONAL, replyId, code: 'tts_model_missing', message: 'gone' } as never)
    reply(PERSONAL, 'a1', 'One. Two. Three. ')
    expect(spoken()).toEqual(['One.'])
    expect(stopSpeaking).not.toHaveBeenCalled()
    reply(PERSONAL, 'a2', 'Fresh. x')
    expect(spoken()).toEqual(['One.', 'Fresh.'])
  })

  it('Given the bridge refuses a sentence, Then the rest of that reply is not sent', async () => {
    speak.mockImplementation(async () => ({ ok: false, error: { code: 'busy', message: 'later' } }))
    reply(PERSONAL, 'a1', 'One. x')
    await Promise.resolve()
    await Promise.resolve()
    reply(PERSONAL, 'a1', 'One. Two. Three. x')
    expect(spoken()).toEqual(['One.'])
    expect(useVoiceStore.getState().speakError?.code).toBe('busy')
  })
})
