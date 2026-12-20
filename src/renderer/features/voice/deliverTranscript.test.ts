import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { registerComposer, type ComposerHandle } from '../chat/composerSend'
import { useDraftStore } from '@/state/draft-store'
import { useSessionsStore } from '@/state/sessions-store'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import { useVoiceStore } from '@/state/voice-store'
import { startTranscriptDelivery } from './deliverTranscript'

function fakeComposer(start: number, end = start): ComposerHandle & { send: Mock; restoreCaret: Mock } {
  return { send: vi.fn(async () => {}), selection: () => ({ start, end }), restoreCaret: vi.fn() }
}

function dictate(sessionId: string, text: string): void {
  useVoiceStore.setState({ activeSessionId: sessionId })
  useVoiceStore.getState().applyTranscript({ sessionId, text, audioMs: 1000, inferMs: 100 })
}

const draftOf = (sessionId: string): string => useDraftStore.getState().bySession[sessionId]?.text ?? ''

let stopDelivery: () => void
let disposers: Array<() => void>

beforeEach(() => {
  // The settings store mirrors two flags onto the root element on every change.
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  useSessionsStore.setState({ sessions: [{ id: 'A' }, { id: 'B' }] as never })
  useDraftStore.setState({ bySession: {} })
  useVoiceStore.setState({ terminal: null, activeSessionId: null })
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceSendOnRelease: false } })
  disposers = []
  stopDelivery = startTranscriptDelivery()
})

afterEach(() => {
  stopDelivery()
  disposers.forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

describe('Given a transcript arrives', () => {
  it('When Session B is focused, Then only the originating Session A draft changes', () => {
    const a = fakeComposer(0)
    const b = fakeComposer(0)
    disposers.push(registerComposer('A', a), registerComposer('B', b))
    useDraftStore.getState().setText('B', 'keep me')
    dictate('A', 'hello there')
    expect(draftOf('A')).toBe('hello there')
    expect(draftOf('B')).toBe('keep me')
    expect(b.restoreCaret).not.toHaveBeenCalled()
  })

  it('When the caret is mid-word, Then spaces are added around the text and the caret lands after it', () => {
    const a = fakeComposer(3)
    disposers.push(registerComposer('A', a))
    useDraftStore.getState().setText('A', 'fixbug')
    dictate('A', 'the')
    expect(draftOf('A')).toBe('fix the bug')
    expect(a.restoreCaret).toHaveBeenCalledWith(8)
  })

  it('When no composer is mounted for the Session, Then the text is appended to its draft', () => {
    useDraftStore.getState().setText('A', 'first')
    dictate('A', 'second')
    expect(draftOf('A')).toBe('first second')
  })

  it('When Send when recording stops is off, Then nothing is sent', () => {
    const a = fakeComposer(0)
    disposers.push(registerComposer('A', a))
    dictate('A', 'ship it')
    expect(a.send).not.toHaveBeenCalled()
  })

  it('When Send when recording stops is on, Then the composer sends once with the whole cleaned draft', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceSendOnRelease: true } })
    const a = fakeComposer(5)
    disposers.push(registerComposer('A', a))
    useDraftStore.getState().setText('A', 'plan:')
    dictate('A', 'Um, ship it')
    expect(a.send).toHaveBeenCalledTimes(1)
    expect(a.send).toHaveBeenCalledWith('plan: Ship it')
  })

  it.each(['click', 'hold'] as const)('When Send when recording stops is on in %s style, Then the transcript is sent the same way', (voiceRecordingStyle) => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceSendOnRelease: true, voiceRecordingStyle } })
    const a = fakeComposer(0)
    disposers.push(registerComposer('A', a))
    dictate('A', 'ship it')
    expect(a.send).toHaveBeenCalledTimes(1)
    expect(a.send).toHaveBeenCalledWith('ship it')
  })

  it('When Send when recording stops is off in click style, Then the text is inserted and nothing is sent', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceSendOnRelease: false, voiceRecordingStyle: 'click' } })
    const a = fakeComposer(0)
    disposers.push(registerComposer('A', a))
    dictate('A', 'ship it')
    expect(draftOf('A')).toBe('ship it')
    expect(a.send).not.toHaveBeenCalled()
  })

  it('When the same terminal event is announced again, Then it is delivered once', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceSendOnRelease: true } })
    const a = fakeComposer(0)
    disposers.push(registerComposer('A', a))
    dictate('A', 'once only')
    const terminal = useVoiceStore.getState().terminal
    useVoiceStore.setState({ terminal: { ...terminal! } })
    useVoiceStore.setState({ lastError: null })
    expect(draftOf('A')).toBe('once only')
    expect(a.send).toHaveBeenCalledTimes(1)
  })

  it('When the cleaned text is empty, Then it neither inserts nor sends', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceSendOnRelease: true } })
    const a = fakeComposer(0)
    disposers.push(registerComposer('A', a))
    useDraftStore.getState().setText('A', 'draft')
    dictate('A', 'um')
    expect(draftOf('A')).toBe('draft')
    expect(a.send).not.toHaveBeenCalled()
    expect(a.restoreCaret).not.toHaveBeenCalled()
  })

  it('When the Session was deleted meanwhile, Then the transcript is dropped', () => {
    useSessionsStore.setState({ sessions: [{ id: 'B' }] as never })
    dictate('A', 'lost words')
    expect(draftOf('A')).toBe('')
  })
})
