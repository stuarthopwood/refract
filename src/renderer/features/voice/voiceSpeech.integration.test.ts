// No DOM here: the shell hooks' effect bodies run against a fake window and bridge, the composer markup renders to a string.
// The fake bridge answers like the backend: a first sentence starts the speaking state, a stop ends it.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useSessionsStore } from '@/state/sessions-store'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import { useSplitStore } from '@/state/split-store'
import { useTranscriptStore } from '@/state/transcript-store'
import { useViewStore } from '@/state/view-store'
import { initVoiceSubscription, useVoiceStore } from '@/state/voice-store'
import type { IpcErrorCode } from '../../../shared/ipc'
import type { VoiceApi, VoiceSpeakError, VoiceSpeakState, VoiceStatus } from '../../../shared/ipc-voice'
import { ComposerVoiceView } from './ComposerVoice'
import { speakMessageFor } from './speakMessages'
import { startSpokenReplies } from './useSpokenReplies'
import { startPushToTalk } from './usePushToTalk'

type Listener = (event: never) => void

const PERSONAL = 'p1'
const PROJECT = 'w1'
const SPACE = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }
const ok = { ok: true as const, value: undefined }
const REPLY = 'First point. Second point. Third point. '

let listeners: { type: string; listener: Listener }[]

function fakeTarget(): { addEventListener: Listener; removeEventListener: Listener } {
  const add = (type: string, listener: Listener) => {
    listeners.push({ type, listener })
  }
  const remove = (type: string, listener: Listener) => {
    listeners = listeners.filter((entry) => !(entry.type === type && entry.listener === listener))
  }
  return { addEventListener: add as unknown as Listener, removeEventListener: remove as unknown as Listener }
}

const keydown = (init: { key: string; code: string; ctrlKey: boolean; shiftKey: boolean }): void => {
  const event = { altKey: false, metaKey: false, repeat: false, isComposing: false, preventDefault() {}, stopPropagation() {}, ...init }
  for (const entry of listeners) if (entry.type === 'keydown') entry.listener(event as never)
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

interface FakeBridge {
  api: Pick<
    VoiceApi,
    | 'getStatus' | 'startRecording' | 'stopRecording' | 'cancelRecording' | 'speak' | 'stopSpeaking' | 'onState' | 'onTranscript' | 'onOutcome' | 'onDownloadProgress' | 'onError' | 'onSpeakState' | 'onSpeakError' | 'onGeminiError'
    | 'onLiveState' | 'onLiveError' | 'onLiveNotice' | 'onTurnAdded' | 'onDelegateSent'
  >
  /** Every request in the order the backend saw it, e.g. `speak:0`, `stopSpeaking`, `start`. */
  calls: string[]
  emitSpeakError(payload: VoiceSpeakError): void
  /** Every later `speak` is refused with this code, as the backend does for a command-layer rejection. */
  refuseSpeak(code: IpcErrorCode): void
}

function fakeBridge(): FakeBridge {
  const calls: string[] = []
  const on = { speakState: (_: VoiceSpeakState) => {}, speakError: (_: VoiceSpeakError) => {}, state: (_: VoiceStatus) => {} }
  const idle: VoiceStatus = { model: 'ready', downloadedBytes: 0, totalBytes: 0, freeBytes: 0, recording: null, tts: { model: 'ready', downloadedBytes: 0, totalBytes: 0, freeBytes: 0, clip: null, speaking: null } }
  let speaking: { sessionId: string; replyId: string } | null = null
  let refusal: IpcErrorCode | null = null
  const api = {
    getStatus: async () => ({ ok: true as const, value: idle }),
    startRecording: async () => {
      calls.push('start')
      return ok
    },
    stopRecording: async () => ok,
    cancelRecording: async () => ok,
    speak: async (sessionId: string, replyId: string, index: number) => {
      calls.push(`speak:${index}`)
      if (refusal) return { ok: false as const, error: { code: refusal, message: 'refused' } }
      if (!speaking || speaking.replyId !== replyId) {
        speaking = { sessionId, replyId }
        on.speakState({ sessionId, replyId, state: 'speaking' })
      }
      return ok
    },
    stopSpeaking: async () => {
      calls.push('stopSpeaking')
      if (speaking) on.speakState({ ...speaking, state: 'idle' })
      speaking = null
      return ok
    },
    onState: (handler: typeof on.state) => ((on.state = handler), () => {}),
    onTranscript: () => () => {},
    onOutcome: () => () => {},
    onDownloadProgress: () => () => {},
    onError: () => () => {},
    onSpeakState: (handler: typeof on.speakState) => ((on.speakState = handler), () => {}),
    onSpeakError: (handler: typeof on.speakError) => ((on.speakError = handler), () => {}),
    onGeminiError: () => () => {},
    onLiveState: () => () => {},
    onLiveError: () => () => {},
    onLiveNotice: () => () => {},
    onTurnAdded: () => () => {},
    onDelegateSent: () => () => {}
  }
  return { api, calls, emitSpeakError: (payload) => on.speakError(payload), refuseSpeak: (code) => (refusal = code) }
}

const upsertReply = (sessionId: string, text: string, streaming = true): void =>
  useTranscriptStore.getState().applyOps(sessionId, [{ op: 'upsert', item: { kind: 'assistant-text', id: 'a1', text, streaming } }])

const setSettings = (patch: Record<string, unknown>): void => useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceInputEnabled: true, voiceRepliesEnabled: true, ...patch } })

// Zustand hooks read their initial state under server rendering, so the view gets the props ComposerVoice derives from the live stores.
function renderSpeech(sessionId: string): string {
  const personal = useSessionsStore.getState().sessions.find((session) => session.id === sessionId)?.kind === 'personal'
  const speechOn = personal && useSettingsStore.getState().settings.voiceRepliesEnabled === true
  const { speaking, speakError } = useVoiceStore.getState()
  const noop = () => {}
  const view = createElement(ComposerVoiceView, {
    enabled: false,
    chord: [],
    phase: null,
    recordingStyle: 'click',
    elapsedMs: 0,
    motionReduced: false,
    errorCode: null,
    downloadPercent: null,
    onStart: noop,
    onStop: noop,
    onCancel: noop,
    onErrorAction: noop,
    speech: speechOn
      ? { speaking: speaking?.sessionId === sessionId, motionReduced: false, errorCode: speakError?.sessionId === sessionId ? speakError.code : null, onStop: noop, onErrorAction: noop }
      : undefined
  })
  return renderToStaticMarkup(createElement(TooltipProvider, null, view))
}

describe('spoken replies with a fake bridge (#2502)', () => {
  let bridge: FakeBridge
  let disposers: Array<() => void>

  beforeEach(async () => {
    listeners = []
    bridge = fakeBridge()
    const target = fakeTarget()
    vi.stubGlobal('window', { ...target, refract: { voice: bridge.api } })
    vi.stubGlobal('document', { ...target, visibilityState: 'visible', documentElement: { dataset: {} } })
    useVoiceStore.setState({ status: null, lastError: null, activeSessionId: null, terminal: null, speaking: null, speakError: null, stopRequests: 0, replyCapped: null })
    useSessionsStore.setState({
      sessions: [
        { id: PERSONAL, kind: 'personal', archivedAt: null, status: 'working' },
        { id: PROJECT, kind: 'project', archivedAt: null, status: 'working' }
      ] as never
    })
    useTranscriptStore.setState({ bySession: {} })
    useTranscriptStore.getState().reset(PERSONAL, [])
    useTranscriptStore.getState().reset(PROJECT, [])
    useSplitStore.setState({ paneSessionIds: [PERSONAL], focusedIndex: 0 })
    useViewStore.setState({ view: 'chat' })
    setSettings({ voiceSendOnRelease: false })
    disposers = [initVoiceSubscription(), startSpokenReplies(), startPushToTalk()]
    await settle()
  })

  afterEach(() => {
    disposers.forEach((dispose) => dispose())
    vi.unstubAllGlobals()
  })

  it('Given a three-sentence reply, Then three speak calls go out in order and the Speaking status shows', async () => {
    upsertReply(PERSONAL, 'First point. Second point. Third point')
    await settle()
    expect(bridge.calls).toEqual(['speak:0', 'speak:1'])
    upsertReply(PERSONAL, 'First point. Second point. Third point.', false)
    await settle()
    expect(bridge.calls).toEqual(['speak:0', 'speak:1', 'speak:2'])
    const html = renderSpeech(PERSONAL)
    expect(html).toContain('data-voice-status="speaking"')
    expect(html).toContain('Stop speaking')
  })

  it('Given a reply being spoken, When Stop speaking is pressed, Then one stop goes out, the rest stays silent and the next reply is spoken', async () => {
    upsertReply(PERSONAL, 'First point. Second point')
    expect(bridge.calls).toEqual(['speak:0'])
    await useVoiceStore.getState().stopSpeaking()
    upsertReply(PERSONAL, REPLY)
    expect(bridge.calls.filter((call) => call === 'stopSpeaking')).toHaveLength(1)
    expect(bridge.calls).toEqual(['speak:0', 'stopSpeaking'])
    expect(renderSpeech(PERSONAL)).toBe('')

    useTranscriptStore.getState().applyOps(PERSONAL, [{ op: 'upsert', item: { kind: 'assistant-text', id: 'a2', text: 'Next reply. x', streaming: true } }])
    await settle()
    expect(bridge.calls).toEqual(['speak:0', 'stopSpeaking', 'speak:0'])
  })

  it('Given the backend refuses a send because a recording is active, Then one message shows and nothing more is sent for that reply', async () => {
    bridge.refuseSpeak('recording-active')
    upsertReply(PERSONAL, 'First point. Second point')
    await settle()
    upsertReply(PERSONAL, 'First point. Second point. Third point. Fourth')
    upsertReply(PERSONAL, 'First point. Second point. Third point. Fourth point.', false)
    await settle()
    expect(bridge.calls).toEqual(['speak:0'])
    const message = speakMessageFor('recording-active').message
    expect(renderSpeech(PERSONAL).split(message)).toHaveLength(2)
  })

  it('Given the same reply in a Project Session, Then nothing is sent and no Speaking status shows', () => {
    useTranscriptStore.getState().applyOps(PROJECT, [{ op: 'upsert', item: { kind: 'assistant-text', id: 'a1', text: REPLY, streaming: true } }])
    expect(bridge.calls).toEqual([])
    expect(renderSpeech(PROJECT)).toBe('')
  })

  it('Given a speech error, Then one message shows and the transcript text is untouched', () => {
    upsertReply(PERSONAL, REPLY)
    const transcript = JSON.stringify(useTranscriptStore.getState().bySession[PERSONAL])
    const replyId = useVoiceStore.getState().speaking?.replyId as string
    const error: VoiceSpeakError = { sessionId: PERSONAL, replyId, code: 'audio_output_unavailable', message: 'device gone' }
    bridge.emitSpeakError(error)
    bridge.emitSpeakError(error)
    const message = speakMessageFor('audio_output_unavailable').message
    expect(renderSpeech(PERSONAL).split(message)).toHaveLength(2)
    expect(JSON.stringify(useTranscriptStore.getState().bySession[PERSONAL])).toBe(transcript)
  })

  it('Given spoken replies are off, Then nothing is sent and no Speaking status mounts', () => {
    setSettings({ voiceRepliesEnabled: false })
    upsertReply(PERSONAL, REPLY)
    expect(bridge.calls).toEqual([])
    useVoiceStore.setState({ speaking: { sessionId: PERSONAL, replyId: 'r1' } })
    expect(renderSpeech(PERSONAL)).toBe('')
  })

  it('Given a reply being spoken, When the push-to-talk chord goes down, Then speech stops before the recording starts', async () => {
    upsertReply(PERSONAL, 'First point. Second point')
    keydown(SPACE)
    await settle()
    expect(bridge.calls).toEqual(['speak:0', 'stopSpeaking', 'start'])
  })
})
