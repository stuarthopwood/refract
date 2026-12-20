// No DOM here: the shell hooks' effect bodies run against a fake window and bridge, the composer markup renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useDraftStore } from '@/state/draft-store'
import { useSessionsStore } from '@/state/sessions-store'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import { useSplitStore } from '@/state/split-store'
import { useViewStore } from '@/state/view-store'
import { initVoiceSubscription, useVoiceStore } from '@/state/voice-store'
import type { VoiceApi, VoiceErrorPayload, VoiceOutcome, VoiceStatus, VoiceTranscript } from '../../../shared/ipc-voice'
import { clearDraftWithEscape, type EscapeClearPorts } from '../chat/composerEscapeClear'
import { registerComposer } from '../chat/composerSend'
import { ComposerVoiceView } from './ComposerVoice'
import { startTranscriptDelivery } from './deliverTranscript'
import { startPushToTalk } from './usePushToTalk'
import { chordDisplay } from './voiceChord'

type Listener = (event: never) => void

interface FakeKeyEvent {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  repeat: boolean
  isComposing: boolean
  prevented: boolean
  stopped: boolean
  preventDefault(): void
  stopPropagation(): void
}

interface Registration {
  type: string
  listener: Listener
  capture: boolean
}

const SPACE = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }
const ESCAPE = { key: 'Escape', code: 'Escape' }
const ok = { ok: true as const, value: undefined }

let registrations: Registration[]

function fakeTarget(): { addEventListener: Listener; removeEventListener: Listener } {
  const add = (type: string, listener: Listener, capture?: boolean | AddEventListenerOptions) => {
    registrations.push({ type, listener, capture: capture === true })
  }
  const remove = (type: string, listener: Listener, capture?: boolean) => {
    registrations = registrations.filter((entry) => !(entry.type === type && entry.listener === listener && entry.capture === (capture === true)))
  }
  return { addEventListener: add as unknown as Listener, removeEventListener: remove as unknown as Listener }
}

/** Capture listeners run first and `stopPropagation` ends the dispatch, as the browser does for window listeners. */
function fire(type: string, init: Partial<FakeKeyEvent> = {}): FakeKeyEvent {
  const event: FakeKeyEvent = {
    key: '',
    code: '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true
    },
    stopPropagation() {
      this.stopped = true
    },
    ...init
  }
  const ordered = [...registrations.filter((entry) => entry.capture), ...registrations.filter((entry) => !entry.capture)]
  for (const entry of ordered) {
    if (entry.type !== type) continue
    if (event.stopped && !entry.capture) break
    entry.listener(event as never)
  }
  return event
}

const keydown = (init: Partial<FakeKeyEvent>) => fire('keydown', init)
const keyup = (init: Partial<FakeKeyEvent>) => fire('keyup', init)

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

interface FakeBridge {
  api: Pick<VoiceApi, 'getStatus' | 'startRecording' | 'stopRecording' | 'cancelRecording' | 'onState' | 'onTranscript' | 'onOutcome' | 'onDownloadProgress' | 'onError'>
  calls: string[]
  /** The backend finishing transcription: back to idle, then the one transcript. */
  emitTranscript(text: string): void
}

/** A bridge that answers the way the backend does: every request echoes the state or terminal event it causes. */
function fakeBridge(): FakeBridge {
  const calls: string[] = []
  const on = { state: (_: VoiceStatus) => {}, transcript: (_: VoiceTranscript) => {}, outcome: (_: VoiceOutcome) => {} }
  const idle: VoiceStatus = { model: 'ready', downloadedBytes: 0, totalBytes: 0, freeBytes: 0, recording: null, tts: { model: 'missing', downloadedBytes: 0, totalBytes: 0, freeBytes: 0, clip: null, speaking: null } }
  const recording = (sessionId: string, phase: 'listening' | 'transcribing'): VoiceStatus => ({ ...idle, recording: { sessionId, startedAt: 0, phase } })
  let sessionId = ''
  const api = {
    getStatus: async () => ({ ok: true as const, value: idle }),
    startRecording: async (id: string) => {
      calls.push('start')
      sessionId = id
      on.state(recording(id, 'listening'))
      return ok
    },
    stopRecording: async () => {
      calls.push('stop')
      on.state(recording(sessionId, 'transcribing'))
      return ok
    },
    cancelRecording: async () => {
      calls.push('cancel')
      on.state(idle)
      on.outcome({ sessionId, kind: 'cancelled' })
      return ok
    },
    onState: (handler: typeof on.state) => ((on.state = handler), () => {}),
    onTranscript: (handler: typeof on.transcript) => ((on.transcript = handler), () => {}),
    onOutcome: (handler: typeof on.outcome) => ((on.outcome = handler), () => {}),
    onDownloadProgress: () => () => {},
    onError: (_: (payload: VoiceErrorPayload) => void) => () => {},
    onSpeakState: () => () => {},
    onSpeakError: () => () => {},
    onGeminiError: () => () => {},
    onLiveState: () => () => {},
    onLiveError: () => () => {},
    onLiveNotice: () => () => {},
    onTurnAdded: () => () => {},
    onDelegateSent: () => () => {}
  }
  return {
    api,
    calls,
    /** The backend finishing transcription: back to idle, then the one transcript. */
    emitTranscript(text: string) {
      on.state(idle)
      on.transcript({ sessionId, text, audioMs: 1000, inferMs: 100 })
    }
  }
}

const draftOf = (): string => useDraftStore.getState().bySession.s1?.text ?? ''
// Zustand hooks read their initial state under server rendering, so the view gets its props from the live stores instead.
function renderComposerVoice(): string {
  const { voiceInputEnabled, voicePushToTalkKey } = useSettingsStore.getState().settings
  const recording = useVoiceStore.getState().status?.recording ?? null
  const noop = () => {}
  const view = createElement(ComposerVoiceView, {
    enabled: voiceInputEnabled === true,
    chord: chordDisplay(voicePushToTalkKey ?? ''),
    phase: recording?.sessionId === 's1' ? recording.phase : null,
    recordingStyle: useSettingsStore.getState().settings.voiceRecordingStyle ?? 'click',
    elapsedMs: 0,
    motionReduced: false,
    errorCode: null,
    downloadPercent: null,
    onStart: noop,
    onStop: noop,
    onCancel: noop,
    onErrorAction: noop
  })
  return renderToStaticMarkup(createElement(TooltipProvider, null, view))
}
const setVoiceEnabled = (voiceInputEnabled: boolean, patch: Partial<typeof DEFAULT_SETTINGS> = {}): void =>
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceInputEnabled, voiceSendOnRelease: false, voiceRecordingStyle: 'hold', ...patch } })

/** What MessageInput's Escape branch does with the draft; it stands down when the event was already handled. */
const composerEscapeClear = (event: FakeKeyEvent): void => {
  if (event.key !== 'Escape' || event.prevented) return
  event.preventDefault()
  const ports: EscapeClearPorts = {
    clearForEscape: () => useDraftStore.getState().clearForEscape('s1'),
    restoreEscapeCleared: () => useDraftStore.getState().restoreEscapeCleared('s1'),
    announce: () => {},
    showCue: () => {},
    hideCue: () => {}
  }
  clearDraftWithEscape(ports)
}

describe('voice shell hooks with a fake bridge (#2500)', () => {
  let bridge: ReturnType<typeof fakeBridge>
  let disposers: Array<() => void>

  beforeEach(() => {
    registrations = []
    bridge = fakeBridge()
    const target = fakeTarget()
    vi.stubGlobal('window', { ...target, refract: { voice: bridge.api } })
    // The settings store mirrors two flags onto the root element on every change.
    vi.stubGlobal('document', { ...target, visibilityState: 'visible', documentElement: { dataset: {} } })
    useVoiceStore.setState({ status: null, lastError: null, activeSessionId: null, terminal: null })
    useSessionsStore.setState({ sessions: [{ id: 's1' }] as never })
    useDraftStore.setState({ bySession: {} })
    useSplitStore.setState({ paneSessionIds: ['s1'], focusedIndex: 0 })
    useViewStore.setState({ view: 'chat' })
    setVoiceEnabled(true)
    // The composer's own listener is added first, so only capture phase and stopPropagation can get ahead of it.
    window.addEventListener('keydown', composerEscapeClear as never)
    disposers = [initVoiceSubscription(), startTranscriptDelivery(), startPushToTalk()]
  })

  afterEach(() => {
    disposers.forEach((dispose) => dispose())
    vi.unstubAllGlobals()
  })

  it('Given voice is on, When the chord goes down, Then the composer shows listening on the same tick', () => {
    expect(renderComposerVoice()).toContain('aria-pressed="false"')
    keydown(SPACE)
    expect(useVoiceStore.getState().status?.recording?.phase).toBe('listening')
    const html = renderComposerVoice()
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('Listening')
  })

  it('Given a recording, When the chord is released and the transcript lands, Then it is inserted at the caret of the real draft', async () => {
    const composer = { send: vi.fn(async () => {}), selection: () => ({ start: 3, end: 3 }), restoreCaret: vi.fn() }
    disposers.push(registerComposer('s1', composer))
    useDraftStore.getState().setText('s1', 'fixbug')
    keydown(SPACE)
    keyup({ ...SPACE })
    await settle()
    expect(bridge.calls).toEqual(['start', 'stop'])
    bridge.emitTranscript('Um, the')
    expect(draftOf()).toBe('fix The bug')
    expect(composer.restoreCaret).toHaveBeenCalledWith(8)
    expect(composer.send).not.toHaveBeenCalled()
  })

  it('Given a draft, When Escape ends a recording, Then the draft is untouched and a later idle Escape clears it as before', async () => {
    useDraftStore.getState().setText('s1', 'keep this')
    keydown(SPACE)
    const during = keydown(ESCAPE)
    await settle()
    expect(bridge.calls).toEqual(['start', 'cancel'])
    expect(during.prevented).toBe(true)
    expect(draftOf()).toBe('keep this')
    expect(useDraftStore.getState().bySession.s1?.escCleared ?? null).toBeNull()

    keydown(ESCAPE)
    expect(draftOf()).toBe('')
    expect(useDraftStore.getState().restoreEscapeCleared('s1')).toBe('keep this')
  })

  describe('click recording style', () => {
    beforeEach(() => setVoiceEnabled(true, { voiceRecordingStyle: 'click' }))

    it('Given click style, When the chord is pressed twice and the transcript lands, Then the real draft gets the text and nothing is sent', async () => {
      const composer = { send: vi.fn(async () => {}), selection: () => ({ start: 3, end: 3 }), restoreCaret: vi.fn() }
      disposers.push(registerComposer('s1', composer))
      useDraftStore.getState().setText('s1', 'fixbug')
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      expect(bridge.calls).toEqual(['start'])
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      expect(bridge.calls).toEqual(['start', 'stop'])
      bridge.emitTranscript('Um, the')
      expect(draftOf()).toBe('fix The bug')
      expect(composer.send).not.toHaveBeenCalled()
    })

    it('Given Send when recording stops is on, When the second press stops the recording, Then the transcript is sent once', async () => {
      setVoiceEnabled(true, { voiceRecordingStyle: 'click', voiceSendOnRelease: true })
      const composer = { send: vi.fn(async () => {}), selection: () => ({ start: 0, end: 0 }), restoreCaret: vi.fn() }
      disposers.push(registerComposer('s1', composer))
      keydown(SPACE)
      await settle()
      keydown(SPACE)
      await settle()
      bridge.emitTranscript('ship it')
      await settle()
      expect(bridge.calls).toEqual(['start', 'stop'])
      expect(composer.send).toHaveBeenCalledTimes(1)
      expect(composer.send).toHaveBeenCalledWith('ship it')
    })

    it('Given a draft, When Escape ends a click recording, Then the draft is untouched', async () => {
      useDraftStore.getState().setText('s1', 'keep this')
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      const during = keydown(ESCAPE)
      await settle()
      expect(bridge.calls).toEqual(['start', 'cancel'])
      expect(during.prevented).toBe(true)
      expect(draftOf()).toBe('keep this')
    })
  })

  it('Given voice is off, Then no Escape interception exists, the chord is left alone and no mic button renders', async () => {
    setVoiceEnabled(false)
    const chord = keydown(SPACE)
    keyup({ ...SPACE })
    await settle()
    expect(chord.prevented).toBe(false)
    expect(bridge.calls).toEqual([])
    expect(registrations.filter((entry) => entry.capture)).toEqual([])
    expect(renderComposerVoice()).toBe('')

    useDraftStore.getState().setText('s1', 'draft')
    keydown(ESCAPE)
    expect(draftOf()).toBe('')
  })
})
