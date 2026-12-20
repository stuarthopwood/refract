import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { DEFAULT_SETTINGS, useSettingsStore } from '@/state/settings-store'
import { useSplitStore } from '@/state/split-store'
import { useViewStore } from '@/state/view-store'
import { useVoiceStore } from '@/state/voice-store'
import { adoptMicStart, startPushToTalk } from './usePushToTalk'
import { deferred } from './deferred.test-utils'

type Listener = (event: never) => void

interface FakeEvent {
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

let registrations: Registration[]
let voice: {
  startRecording: Mock
  stopRecording: Mock
  cancelRecording: Mock
  stopSpeaking: Mock
}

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
function fire(type: string, init: Partial<FakeEvent> = {}): FakeEvent {
  const event: FakeEvent = {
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

const keydown = (init: Partial<FakeEvent>) => fire('keydown', init)
const keyup = (init: Partial<FakeEvent>) => fire('keyup', init)

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

// The suite's existing cases describe the hold style; click mode opts in per test.
function enableVoice(patch: Record<string, unknown> = {}): void {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceInputEnabled: true, voiceRecordingStyle: 'hold', ...patch } })
}

describe('startPushToTalk (#2500)', () => {
  let dispose: () => void

  beforeEach(() => {
    registrations = []
    voice = {
      startRecording: vi.fn(async () => ({ ok: true, value: undefined })),
      stopRecording: vi.fn(async () => ({ ok: true, value: undefined })),
      cancelRecording: vi.fn(async () => ({ ok: true, value: undefined })),
      stopSpeaking: vi.fn(async () => ({ ok: true, value: undefined }))
    }
    const target = fakeTarget()
    vi.stubGlobal('window', { ...target, refract: { voice } })
    // The settings store mirrors two flags onto the root element on every change.
    vi.stubGlobal('document', { ...target, visibilityState: 'visible', documentElement: { dataset: {} } })
    useVoiceStore.setState({ status: null, lastError: null, lastErrorModel: null, activeSessionId: null, terminal: null })
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    useSplitStore.setState({ paneSessionIds: ['s1'], focusedIndex: 0 })
    useViewStore.setState({ view: 'chat' })
    enableVoice()
    dispose = startPushToTalk()
  })

  afterEach(() => {
    dispose()
    vi.unstubAllGlobals()
  })

  it('Given the chord is held, When the key auto-repeats, Then the recording is not restarted', async () => {
    keydown(SPACE)
    keydown({ ...SPACE, repeat: true })
    keydown({ ...SPACE, repeat: true })
    await settle()
    expect(voice.startRecording).toHaveBeenCalledTimes(1)
    expect(voice.startRecording).toHaveBeenCalledWith('s1')
  })

  it('Given a recording, When the main key is released while the modifiers are still down, Then it stops', async () => {
    keydown(SPACE)
    keyup({ ...SPACE })
    await settle()
    expect(voice.stopRecording).toHaveBeenCalledTimes(1)
  })

  it('Given a recording, When the main key is released after the modifiers, Then it still stops', async () => {
    keydown(SPACE)
    keyup({ key: ' ', code: 'Space' })
    await settle()
    expect(voice.stopRecording).toHaveBeenCalledTimes(1)
  })

  it('Given a recording, When a chord modifier is released first, Then it stops', async () => {
    keydown(SPACE)
    keyup({ key: 'Control', code: 'ControlLeft', shiftKey: true })
    await settle()
    expect(voice.stopRecording).toHaveBeenCalledTimes(1)
  })

  it('Given a recording, When an unrelated key is released, Then it keeps listening', async () => {
    keydown(SPACE)
    keyup({ key: 'a', code: 'KeyA', ctrlKey: true, shiftKey: true })
    await settle()
    expect(voice.stopRecording).not.toHaveBeenCalled()
  })

  it('Given a recording, When the window loses focus, Then it is cancelled, not transcribed', async () => {
    keydown(SPACE)
    fire('blur')
    await settle()
    expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
    expect(voice.stopRecording).not.toHaveBeenCalled()
  })

  it('Given IME composition, When the chord keydown arrives, Then it is ignored', async () => {
    keydown({ ...SPACE, isComposing: true })
    await settle()
    expect(voice.startRecording).not.toHaveBeenCalled()
  })

  it('Given voice is off, When the chord is pressed, Then nothing starts and the key is left alone', async () => {
    enableVoice({ voiceInputEnabled: false })
    const event = keydown(SPACE)
    await settle()
    expect(voice.startRecording).not.toHaveBeenCalled()
    expect(event.prevented).toBe(false)
  })

  it('Given no focused Session, When the chord is pressed, Then nothing starts', async () => {
    useSplitStore.setState({ paneSessionIds: [], focusedIndex: 0 })
    keydown(SPACE)
    await settle()
    expect(voice.startRecording).not.toHaveBeenCalled()
  })

  it('Given a split, When the chord is pressed, Then the focused pane owns the recording', async () => {
    useSplitStore.setState({ paneSessionIds: ['s1', 's2'], focusedIndex: 1 })
    keydown(SPACE)
    await settle()
    expect(voice.startRecording).toHaveBeenCalledWith('s2')
  })

  it('Given a recording, When Escape is pressed, Then it cancels and never reaches the composer handler', async () => {
    const composerEscape = vi.fn()
    window.addEventListener('keydown', composerEscape)
    keydown(SPACE)
    const event = keydown({ key: 'Escape', code: 'Escape' })
    await settle()
    expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
    expect(event.prevented).toBe(true)
    expect(composerEscape).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }))
  })

  it('Given no recording, When Escape is pressed, Then the composer still receives it', async () => {
    const composerEscape = vi.fn()
    window.addEventListener('keydown', composerEscape)
    const event = keydown({ key: 'Escape', code: 'Escape' })
    await settle()
    expect(composerEscape).toHaveBeenCalledTimes(1)
    expect(event.prevented).toBe(false)
    expect(voice.cancelRecording).not.toHaveBeenCalled()
  })

  it('Given a recording that ended by release, When Escape is pressed, Then it is no longer intercepted', async () => {
    const composerEscape = vi.fn()
    window.addEventListener('keydown', composerEscape)
    keydown(SPACE)
    keyup({ ...SPACE })
    keydown({ key: 'Escape', code: 'Escape' })
    expect(composerEscape).toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }))
  })

  it('Given the previous recording is transcribing, When the chord is pressed again, Then it is ignored', async () => {
    keydown(SPACE)
    keyup({ ...SPACE })
    await settle()
    keydown(SPACE)
    await settle()
    expect(voice.startRecording).toHaveBeenCalledTimes(1)
  })

  it('Given the chord is rebound, When the new chord is pressed, Then it records without a remount and the old one does not', async () => {
    enableVoice({ voicePushToTalkKey: 'Ctrl+Alt+KeyK' })
    keydown(SPACE)
    await settle()
    expect(voice.startRecording).not.toHaveBeenCalled()
    keydown({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true })
    await settle()
    expect(voice.startRecording).toHaveBeenCalledTimes(1)
  })

  // Mutation: compare the final token to `event.key`, so a stored `KeyD`, `F9` or `Digit5` (the capture field's names) never fires.
  it.each([
    ['Ctrl+Alt+KeyD', { key: 'd', code: 'KeyD', ctrlKey: true, altKey: true }, { key: 'x', code: 'KeyD', ctrlKey: true, altKey: true, shiftKey: true }],
    ['Ctrl+Alt+F9', { key: 'F9', code: 'F9', ctrlKey: true, altKey: true }, { key: 'F9', code: 'F9', ctrlKey: true }],
    ['Ctrl+Shift+Digit5', { key: '%', code: 'Digit5', ctrlKey: true, shiftKey: true }, { key: '5', code: 'Digit5', ctrlKey: true }]
  ])('Given the chord is rebound to %s, When it is pressed and released, Then it starts then stops, and wrong modifiers never start', async (setting, chord, wrongModifiers) => {
    enableVoice({ voicePushToTalkKey: setting })
    keydown(wrongModifiers)
    await settle()
    expect(voice.startRecording).not.toHaveBeenCalled()
    keydown(chord)
    await settle()
    expect(voice.startRecording).toHaveBeenCalledWith('s1')
    keyup({ key: chord.key, code: chord.code })
    await settle()
    expect(voice.stopRecording).toHaveBeenCalledTimes(1)
  })

  it('Given modifiers are pressed one by one before the key, When Space lands, Then one recording starts', async () => {
    keydown({ key: 'Shift', code: 'ShiftLeft', shiftKey: true })
    keydown({ key: 'Control', code: 'ControlLeft', shiftKey: true, ctrlKey: true })
    keydown(SPACE)
    keydown({ ...SPACE, repeat: true })
    await settle()
    expect(voice.startRecording).toHaveBeenCalledTimes(1)
  })

  it('Given the backend refuses the start, When the chord is released, Then no stop is sent and a retry can start', async () => {
    voice.startRecording.mockResolvedValueOnce({ ok: false, error: { code: 'busy', message: 'busy' } })
    keydown(SPACE)
    await settle()
    keyup({ ...SPACE })
    await settle()
    expect(voice.stopRecording).not.toHaveBeenCalled()
    keydown(SPACE)
    await settle()
    expect(voice.startRecording).toHaveBeenCalledTimes(2)
  })

  it('Given the mic button started a recording, When Escape or a blur arrives, Then it is cancelled without a chord start', async () => {
    const listening = { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never
    useVoiceStore.setState({ status: listening })
    keydown({ key: 'Escape', code: 'Escape' })
    await settle()
    expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
    useVoiceStore.setState({ status: { model: 'ready', recording: null } as never })
    useVoiceStore.setState({ status: listening })
    fire('blur')
    await settle()
    expect(voice.cancelRecording).toHaveBeenCalledTimes(2)
    expect(voice.startRecording).not.toHaveBeenCalled()
  })

  it('Given the mic button started a recording with Space, When Space is released, Then the chord handler does not stop it', async () => {
    useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never })
    keyup({ key: ' ', code: 'Space' })
    await settle()
    expect(voice.stopRecording).not.toHaveBeenCalled()
  })

  describe('mic button start in flight', () => {
    it('Given the mic button start has not resolved, When Escape arrives, Then the key is taken and the recording is cancelled once accepted', async () => {
      const composerEscape = vi.fn()
      window.addEventListener('keydown', composerEscape)
      const started = deferred<boolean>()
      adoptMicStart(started.promise)
      const event = keydown({ key: 'Escape', code: 'Escape' })
      await settle()
      expect(event.prevented).toBe(true)
      expect(composerEscape).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }))
      expect(voice.cancelRecording).not.toHaveBeenCalled()
      started.resolve(true)
      await settle()
      expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
    })

    it('Given the mic button start has not resolved, When the window blurs, Then the recording is cancelled once accepted', async () => {
      const started = deferred<boolean>()
      adoptMicStart(started.promise)
      fire('blur')
      started.resolve(true)
      await settle()
      expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
    })

    it('Given the mic button start is refused, When Escape arrived meanwhile, Then there is nothing to cancel', async () => {
      const started = deferred<boolean>()
      adoptMicStart(started.promise)
      keydown({ key: 'Escape', code: 'Escape' })
      started.resolve(false)
      await settle()
      expect(voice.cancelRecording).not.toHaveBeenCalled()
    })

    it('Given the mic button start is accepted with no Escape, Then nothing is cancelled', async () => {
      adoptMicStart(Promise.resolve(true))
      await settle()
      expect(voice.cancelRecording).not.toHaveBeenCalled()
    })
  })

  it('Given a recording, When a reply-voice error is recorded, Then push-to-talk keeps its phase and Escape still cancels', async () => {
    useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never })
    useVoiceStore.setState({ lastError: { code: 'tts_model_corrupt', message: 'bad' }, lastErrorModel: 'tts' })
    keydown({ key: 'Escape', code: 'Escape' })
    await settle()
    expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
  })

  it('Given a recording, When a speech-to-text error is recorded, Then push-to-talk enters its error phase and Escape is left alone', async () => {
    useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never })
    useVoiceStore.setState({ lastError: { code: 'mic_disconnected', message: 'gone' }, lastErrorModel: null })
    keydown({ key: 'Escape', code: 'Escape' })
    await settle()
    expect(voice.cancelRecording).not.toHaveBeenCalled()
  })

  describe('speech (#2502)', () => {
    it('Given a reply is speaking, When the chord goes down, Then speech is stopped before the recording starts', async () => {
      const order: string[] = []
      voice.stopSpeaking.mockImplementation(async () => {
        await Promise.resolve()
        order.push('stopSpeaking')
        return { ok: true, value: undefined }
      })
      voice.startRecording.mockImplementation(async () => {
        order.push('startRecording')
        return { ok: true, value: undefined }
      })
      useVoiceStore.setState({ speaking: { sessionId: 's1', replyId: 'r1' } })
      keydown(SPACE)
      expect(voice.startRecording).not.toHaveBeenCalled()
      await settle()
      expect(order).toEqual(['stopSpeaking', 'startRecording'])
    })

    it('Given nothing is speaking, When the chord goes down, Then only the recording starts', async () => {
      useVoiceStore.setState({ speaking: null })
      keydown(SPACE)
      await settle()
      expect(voice.stopSpeaking).not.toHaveBeenCalled()
      expect(voice.startRecording).toHaveBeenCalledWith('s1')
    })

    it('Given speech is being stopped, When the chord is released first, Then the recording that never opened is not stopped', async () => {
      useVoiceStore.setState({ speaking: { sessionId: 's1', replyId: 'r1' } })
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
    })
  })

  describe('click recording style', () => {
    beforeEach(() => enableVoice({ voiceRecordingStyle: 'click' }))

    it('Given click mode, When the chord is pressed twice with a keyup between, Then it starts then stops', async () => {
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
      expect(voice.stopRecording).not.toHaveBeenCalled()
      useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never })
      keydown(SPACE)
      await settle()
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
    })

    it('Given click mode, When the chord auto-repeats, Then the held key neither restarts nor stops', async () => {
      keydown(SPACE)
      keydown({ ...SPACE, repeat: true })
      keydown({ ...SPACE, repeat: true })
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
      expect(voice.stopRecording).not.toHaveBeenCalled()
    })

    it('Given the start is still pending, When the chord is pressed again, Then one stop follows the start and there is no second start', async () => {
      const start = deferred<{ ok: true; value: undefined }>()
      voice.startRecording.mockReturnValueOnce(start.promise)
      keydown(SPACE)
      keydown(SPACE)
      await settle()
      expect(voice.stopRecording).not.toHaveBeenCalled()
      start.resolve({ ok: true, value: undefined })
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
    })

    it('Given a stop is queued behind the start, When the chord is pressed a third time, Then no duplicate stop is sent', async () => {
      const start = deferred<{ ok: true; value: undefined }>()
      voice.startRecording.mockReturnValueOnce(start.promise)
      keydown(SPACE)
      keydown(SPACE)
      keydown(SPACE)
      start.resolve({ ok: true, value: undefined })
      await settle()
      keydown(SPACE)
      await settle()
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
    })

    it('Given the backend refuses the start, When the chord is pressed again, Then it retries', async () => {
      voice.startRecording.mockResolvedValueOnce({ ok: false, error: { code: 'busy', message: 'busy' } })
      keydown(SPACE)
      await settle()
      keydown(SPACE)
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(2)
      expect(voice.stopRecording).not.toHaveBeenCalled()
    })

    it('Given a second press queued a stop and the start is then refused, Then no stop is sent and a later press starts', async () => {
      const start = deferred<{ ok: false; error: { code: string; message: string } }>()
      voice.startRecording.mockReturnValueOnce(start.promise)
      keydown(SPACE)
      keydown(SPACE)
      start.resolve({ ok: false, error: { code: 'busy', message: 'busy' } })
      await settle()
      expect(voice.stopRecording).not.toHaveBeenCalled()
      keydown(SPACE)
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(2)
    })

    it('Given the recording is transcribing, When the chord is pressed, Then it neither stops nor starts', async () => {
      keydown(SPACE)
      await settle()
      useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'transcribing' } } as never })
      keydown(SPACE)
      await settle()
      expect(voice.stopRecording).not.toHaveBeenCalled()
      expect(voice.startRecording).toHaveBeenCalledTimes(1)
    })

    it('Given a click-mode recording, When the page is hidden, Then it is cancelled', async () => {
      keydown(SPACE)
      await settle()
      Object.assign(document, { visibilityState: 'hidden' })
      fire('visibilitychange')
      await settle()
      expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
      expect(voice.stopRecording).not.toHaveBeenCalled()
    })

    it('Given Escape during a click-mode recording, Then the key is taken and the composer handler never sees it', async () => {
      const composerEscape = vi.fn()
      window.addEventListener('keydown', composerEscape)
      keydown(SPACE)
      const event = keydown({ key: 'Escape', code: 'Escape' })
      await settle()
      expect(event.prevented).toBe(true)
      expect(composerEscape).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }))
      expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
    })

    it('Given a hold-style recording, When the setting changes to click mid-recording, Then the release still stops it', async () => {
      enableVoice({ voiceRecordingStyle: 'hold' })
      keydown(SPACE)
      await settle()
      enableVoice({ voiceRecordingStyle: 'click' })
      keyup({ ...SPACE })
      await settle()
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
    })

    it('Given the mic button started a recording, When the chord is pressed, Then it stops', async () => {
      useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never })
      keydown(SPACE)
      await settle()
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
      expect(voice.startRecording).not.toHaveBeenCalled()
    })

    it('Given a click-mode recording, When Escape or a blur arrives, Then it is cancelled', async () => {
      keydown(SPACE)
      keydown({ key: 'Escape', code: 'Escape' })
      await settle()
      expect(voice.cancelRecording).toHaveBeenCalledTimes(1)
      keydown(SPACE)
      fire('blur')
      await settle()
      expect(voice.cancelRecording).toHaveBeenCalledTimes(2)
      expect(voice.stopRecording).not.toHaveBeenCalled()
    })

    it('Given the style is missing, When the chord is pressed, Then it behaves as click', async () => {
      enableVoice({ voiceRecordingStyle: undefined })
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      expect(voice.stopRecording).not.toHaveBeenCalled()
    })

    it('Given the style changes to hold mid-recording, Then the running click recording ignores the release and the next one holds', async () => {
      keydown(SPACE)
      await settle()
      enableVoice({ voiceRecordingStyle: 'hold' })
      keyup({ ...SPACE })
      await settle()
      expect(voice.stopRecording).not.toHaveBeenCalled()
      useVoiceStore.setState({ status: { model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } } as never })
      useVoiceStore.setState({ status: { model: 'ready', recording: null } as never })
      keydown(SPACE)
      keyup({ ...SPACE })
      await settle()
      expect(voice.startRecording).toHaveBeenCalledTimes(2)
      expect(voice.stopRecording).toHaveBeenCalledTimes(1)
    })
  })
})
