import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GeminiVoiceErrorEvent } from '../../shared/gemini-voice'
import type { VoiceApi, VoiceStatus } from '../../shared/ipc-voice'
import { useVoiceGeminiStore } from './voice-gemini-store'
import { initVoiceSubscription, useVoiceStore } from './voice-store'

const idle: VoiceStatus = { model: 'ready', downloadedBytes: 10, totalBytes: 10, freeBytes: 99, recording: null, tts: { model: 'missing', downloadedBytes: 0, totalBytes: 98_337_865, freeBytes: 99, clip: null, speaking: null } }

type Handlers = Record<
  'state' | 'progress' | 'transcript' | 'outcome' | 'error' | 'speakState' | 'speakError' | 'geminiError' | 'liveState' | 'liveError' | 'liveNotice' | 'turnAdded' | 'delegateSent',
  (payload: never) => void
>

function stubVoice(overrides: Partial<VoiceApi> = {}) {
  const handlers = {} as Handlers
  const subscribe = (name: keyof Handlers) => (handler: (payload: never) => void) => {
    handlers[name] = handler
    return () => {}
  }
  const api = {
    getStatus: vi.fn(async () => ({ ok: true, value: idle })),
    download: vi.fn(async () => ({ ok: true, value: idle })),
    cancelDownload: vi.fn(async () => ({ ok: true, value: undefined })),
    removeModel: vi.fn(async () => ({ ok: true, value: idle })),
    startRecording: vi.fn(async () => ({ ok: true, value: undefined })),
    stopRecording: vi.fn(async () => ({ ok: true, value: undefined })),
    cancelRecording: vi.fn(async () => ({ ok: true, value: undefined })),
    onState: subscribe('state'),
    onDownloadProgress: subscribe('progress'),
    onTranscript: subscribe('transcript'),
    onOutcome: subscribe('outcome'),
    onError: subscribe('error'),
    onSpeakState: subscribe('speakState'),
    onSpeakError: subscribe('speakError'),
    onGeminiError: subscribe('geminiError'),
    onLiveState: subscribe('liveState'),
    onLiveError: subscribe('liveError'),
    onLiveNotice: subscribe('liveNotice'),
    onTurnAdded: subscribe('turnAdded'),
    onDelegateSent: subscribe('delegateSent'),
    liveStart: vi.fn(async () => ({ ok: true, value: undefined })),
    liveStop: vi.fn(async () => ({ ok: true, value: undefined })),
    ...overrides
  }
  vi.stubGlobal('window', { refract: { voice: api } })
  return { api, handlers }
}

const transcript = (sessionId: string, text = 'hello') => ({ sessionId, text, audioMs: 1000, inferMs: 200 })

beforeEach(() => {
  useVoiceStore.setState({
    available: true, status: null, progress: null, ttsProgress: null, speaking: null, speakError: null, lastError: null, terminal: null, activeSessionId: null,
    live: null, liveStartedAt: null, liveError: null, liveNotices: {}, voiceTurns: {}, delegatedMessages: {}
  })
  useVoiceGeminiStore.setState(useVoiceGeminiStore.getInitialState(), true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('voice events', () => {
  it('applies voice:state and clears progress once the model is no longer downloading', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.progress({ file: 'm.bin', fileBytes: 1, fileTotal: 2, downloadedBytes: 1, totalBytes: 2 } as never)
    expect(useVoiceStore.getState().progress?.downloadedBytes).toBe(1)
    handlers.state({ ...idle, model: 'downloading' } as never)
    expect(useVoiceStore.getState().progress).not.toBeNull()
    handlers.state(idle as never)
    expect(useVoiceStore.getState()).toMatchObject({ status: idle, progress: null })
  })

  it('loads the first status on subscribe', async () => {
    stubVoice()
    initVoiceSubscription()
    await vi.waitFor(() => expect(useVoiceStore.getState().status).toEqual(idle))
  })

  it('keeps voice:error with no recording as the last error without ending anything', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.error({ sessionId: null, code: 'network', message: 'offline' } as never)
    expect(useVoiceStore.getState().lastError).toEqual({ code: 'network', message: 'offline' })
    expect(useVoiceStore.getState().activeSessionId).toBe('s1')
    expect(useVoiceStore.getState().terminal).toBeNull()
  })

  it('surfaces a recording error as the terminal event and the last error', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.error({ sessionId: 's1', code: 'mic_unavailable', message: 'no mic' } as never)
    expect(useVoiceStore.getState().terminal).toMatchObject({ kind: 'error', sessionId: 's1' })
    expect(useVoiceStore.getState().lastError?.code).toBe('mic_unavailable')
  })

  const transcribing = { ...idle, recording: { sessionId: 's1', phase: 'transcribing', startedAt: 1 } } as unknown as VoiceStatus

  it.each([
    ['a recording error', 'error', { sessionId: 's1', code: 'mic_unavailable', message: 'no mic' }],
    ['a dictation Gemini error', 'geminiError', { mode: 'dictation', code: 'gemini_offline', message: 'Could not reach Google.' }],
    ['a Live error', 'liveError', { sessionId: 's1', code: 'gemini_offline', message: 'No connection.', canUseLocal: false }]
  ] as const)('%s_clears_a_stuck_recording_so_Transcribing_cannot_outlive_it', async (_name, event, payload) => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.state(transcribing as never)
    expect(useVoiceStore.getState().status?.recording?.phase).toBe('transcribing')
    handlers[event](payload as never)
    expect(useVoiceStore.getState().status?.recording).toBeNull()
  })

  it('an_error_with_no_recording_leaves_the_recording_shown', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.state(transcribing as never)
    handlers.error({ sessionId: null, code: 'network', message: 'offline' } as never)
    expect(useVoiceStore.getState().status?.recording?.phase).toBe('transcribing')
  })
})

describe('Gemini Dictation (#2932, FR-E1, FR-E4)', () => {
  const failure = (code: GeminiVoiceErrorEvent['code'] = 'gemini_offline'): GeminiVoiceErrorEvent => ({ mode: 'dictation', code, message: 'Could not reach Google.' })

  it('a_start_with_no_one_shot_flag_sends_only_the_session_id', async () => {
    const { api } = stubVoice()
    await useVoiceStore.getState().startRecording('s1')
    expect(api.startRecording).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('use_local_this_time_for_Dictation_applies_to_the_next_start_only_and_leaves_Live_and_Replies_alone', async () => {
    const startRecording = vi.fn(async () => ({ ok: true, value: undefined }))
    stubVoice({ startRecording: startRecording as never })
    useVoiceGeminiStore.getState().useLocalThisTime('dictation')
    await useVoiceStore.getState().startRecording('s1')
    await useVoiceStore.getState().startRecording('s2')
    expect(startRecording.mock.calls).toEqual([['s1', true], ['s2']])
    useVoiceGeminiStore.getState().useLocalThisTime('live')
    await useVoiceStore.getState().startRecording('s3')
    expect(startRecording).toHaveBeenLastCalledWith('s3')
    expect(useVoiceGeminiStore.getState().localOnce).toEqual({ live: true })
  })

  it('a_dismissed_dictation_alert_drops_an_unused_one_shot_flag_so_a_later_start_is_not_local', async () => {
    const startRecording = vi.fn(async () => ({ ok: true, value: undefined }))
    stubVoice({ startRecording: startRecording as never })
    useVoiceGeminiStore.getState().useLocalThisTime('dictation')
    useVoiceStore.getState().clearError()
    await useVoiceStore.getState().startRecording('s1')
    expect(startRecording).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('a_replacing_dictation_error_drops_an_unused_one_shot_flag', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    useVoiceGeminiStore.getState().useLocalThisTime('dictation')
    handlers.geminiError(failure('gemini_rate_limited') as never)
    expect(useVoiceGeminiStore.getState().localOnce).toEqual({})
  })

  it('clearing_the_dictation_alert_leaves_the_Live_and_Replies_flags_alone', () => {
    stubVoice()
    useVoiceGeminiStore.getState().useLocalThisTime('live')
    useVoiceGeminiStore.getState().useLocalThisTime('replies')
    useVoiceStore.getState().clearError()
    expect(useVoiceGeminiStore.getState().localOnce).toEqual({ live: true, replies: true })
  })

  it('an_explicit_local_once_retry_sends_local_once_without_arming_the_flag', async () => {
    const startRecording = vi.fn(async () => ({ ok: true, value: undefined }))
    stubVoice({ startRecording: startRecording as never })
    await useVoiceStore.getState().startRecording('s1', true)
    await useVoiceStore.getState().startRecording('s2')
    expect(startRecording.mock.calls).toEqual([['s1', true], ['s2']])
  })

  it('a_dictation_error_after_the_call_returned_fills_the_dictation_error_slot_and_ends_the_recording', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.geminiError(failure() as never)
    const state = useVoiceStore.getState()
    expect(state.lastError).toEqual({ code: 'gemini_offline', message: 'Could not reach Google.' })
    expect(state.lastErrorModel).toBeNull()
    expect(state.activeSessionId).toBeNull()
    expect(state.terminal).toMatchObject({ kind: 'error', sessionId: 's1', error: { code: 'gemini_offline' } })
  })

  it('a_dictation_error_with_no_recording_here_still_shows_without_inventing_a_terminal', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError(failure('gemini_invalid_key') as never)
    expect(useVoiceStore.getState().lastError?.code).toBe('gemini_invalid_key')
    expect(useVoiceStore.getState().terminal).toBeNull()
  })
})

describe('one terminal event per recording', () => {
  it('ignores a second terminal event for the same recording', async () => {
    // Mutation: apply every event, so a late outcome overwrites the transcript the composer already inserted.
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.transcript(transcript('s1') as never)
    const first = useVoiceStore.getState().terminal
    handlers.outcome({ sessionId: 's1', kind: 'empty' } as never)
    handlers.transcript(transcript('s1', 'again') as never)
    expect(useVoiceStore.getState().terminal).toBe(first)
    expect(first).toMatchObject({ kind: 'transcript', payload: { text: 'hello' } })
  })

  it('ignores a terminal event for a Session that is not recording', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.transcript(transcript('other') as never)
    expect(useVoiceStore.getState().terminal).toBeNull()
  })

  it('gives each recording a fresh seq so a consumer effect re-runs', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.outcome({ sessionId: 's1', kind: 'too-short' } as never)
    const first = useVoiceStore.getState().terminal?.seq
    await useVoiceStore.getState().startRecording('s1')
    handlers.outcome({ sessionId: 's1', kind: 'too-short' } as never)
    expect(useVoiceStore.getState().terminal?.seq).toBe((first ?? 0) + 1)
  })

  it('adopts a recording the backend reports that this window did not start', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.state({ ...idle, recording: { sessionId: 's9', startedAt: 1, phase: 'listening' } } as never)
    handlers.transcript(transcript('s9') as never)
    expect(useVoiceStore.getState().terminal).toMatchObject({ kind: 'transcript' })
  })
})

describe('startRecording', () => {
  it('clears the previous error on the next start', async () => {
    stubVoice()
    useVoiceStore.setState({ lastError: { code: 'mic_unavailable', message: 'no mic' } })
    await expect(useVoiceStore.getState().startRecording('s1')).resolves.toBe(true)
    expect(useVoiceStore.getState().lastError).toBeNull()
  })

  it('records a refused start and does not leave the Session active', async () => {
    // Mutation: keep activeSessionId after a refusal, so the next real recording's terminal is mistaken for a duplicate.
    const error = { code: 'busy', message: 'already recording' }
    stubVoice({ startRecording: vi.fn(async () => ({ ok: false as const, error })) as never })
    await expect(useVoiceStore.getState().startRecording('s1')).resolves.toBe(false)
    expect(useVoiceStore.getState()).toMatchObject({ lastError: error, activeSessionId: null })
  })
})

describe('download', () => {
  it('stores the verified status and resolves true', async () => {
    stubVoice()
    await expect(useVoiceStore.getState().download()).resolves.toBe(true)
    expect(useVoiceStore.getState().status).toEqual(idle)
  })

  it('does not report a developer cancellation as an error', async () => {
    stubVoice({ download: vi.fn(async () => ({ ok: false as const, error: { code: 'cancelled', message: 'stopped' } })) as never })
    await expect(useVoiceStore.getState().download()).resolves.toBe(false)
    expect(useVoiceStore.getState().lastError).toBeNull()
  })

  it('records a network failure', async () => {
    stubVoice({ download: vi.fn(async () => ({ ok: false as const, error: { code: 'network', message: 'offline' } })) as never })
    await useVoiceStore.getState().download()
    expect(useVoiceStore.getState().lastError?.code).toBe('network')
  })
})

const liveError = { sessionId: 's1', code: 'gemini_offline', message: 'No connection to Gemini. Check your network.', canUseLocal: false } as const
const turn = (id: string, at: number) => ({ id, liveSessionId: 'live-1', role: 'user' as const, text: id, at })

describe('live events', () => {
  it('keeps the newest voice:liveState, provider included, and leaves recording state alone', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().startRecording('s1')
    handlers.liveState({ sessionId: 's1', state: 'listening', provider: 'gemini' } as never)
    expect(useVoiceStore.getState()).toMatchObject({ live: { state: 'listening', provider: 'gemini' }, activeSessionId: 's1', lastError: null })
  })

  it('shows a voice:liveError until the next run begins, then clears it', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.liveError(liveError as never)
    expect(useVoiceStore.getState().liveError).toEqual(liveError)
    handlers.liveState({ sessionId: 's1', state: 'ended', provider: 'gemini', reason: 'error' } as never)
    expect(useVoiceStore.getState().liveError).toEqual(liveError)
    handlers.liveState({ sessionId: 's1', state: 'connecting', provider: 'gemini' } as never)
    expect(useVoiceStore.getState().liveError).toBeNull()
  })

  it('keeps each voice:liveNotice per Session with its arrival time, without touching the live state or error', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.liveState({ sessionId: 's1', state: 'listening', provider: 'gemini' } as never)
    handlers.liveNotice({ sessionId: 's1', kind: 'playback-dropped', message: '' } as never)
    vi.setSystemTime(2000)
    handlers.liveNotice({ sessionId: 's1', kind: 'idle-timeout', message: 'Stopped after silence.' } as never)
    const state = useVoiceStore.getState()
    expect(state.liveNotices.s1?.map((entry) => [entry.notice.kind, entry.at])).toEqual([['playback-dropped', 1000], ['idle-timeout', 2000]])
    expect(state).toMatchObject({ live: { state: 'listening' }, liveError: null })
  })

  it('keeps a Live notice when the next run begins, since it is already a transcript row', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.liveNotice({ sessionId: 's1', kind: 'limit', message: 'Time limit reached.' } as never)
    handlers.liveState({ sessionId: 's1', state: 'connecting', provider: 'gemini' } as never)
    expect(useVoiceStore.getState().liveNotices.s1).toHaveLength(1)
  })

  it('collects voice:turnAdded per Session in arrival order and drops a repeated id', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.turnAdded({ sessionId: 's1', turn: turn('t1', 10) } as never)
    handlers.turnAdded({ sessionId: 's1', turn: turn('t2', 20) } as never)
    handlers.turnAdded({ sessionId: 's1', turn: turn('t1', 10) } as never)
    handlers.turnAdded({ sessionId: 's2', turn: turn('t3', 30) } as never)
    const { voiceTurns } = useVoiceStore.getState()
    expect(voiceTurns.s1?.map((entry) => entry.id)).toEqual(['t1', 't2'])
    expect(voiceTurns.s2?.map((entry) => entry.id)).toEqual(['t3'])
  })

  it('records the message ids voice:delegateSent forwarded, once each', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.delegateSent({ sessionId: 's1', messageId: 'm1' } as never)
    handlers.delegateSent({ sessionId: 's1', messageId: 'm1' } as never)
    expect(useVoiceStore.getState().delegatedMessages).toEqual({ s1: ['m1'] })
  })
})

describe('starting and stopping Live', () => {
  it('passes localOnce only when asked and clears the last failure first', async () => {
    const { api } = stubVoice()
    useVoiceStore.setState({ liveError: liveError as never })
    await expect(useVoiceStore.getState().startLive('s1')).resolves.toBe(true)
    expect(api.liveStart).toHaveBeenLastCalledWith('s1', undefined)
    expect(useVoiceStore.getState().liveError).toBeNull()
    await useVoiceStore.getState().startLive('s1', true)
    expect(api.liveStart).toHaveBeenLastCalledWith('s1', { localOnce: true })
  })

  it('turns a refused start into a Live failure with the backend code and no local fallback', async () => {
    stubVoice({ liveStart: vi.fn(async () => ({ ok: false as const, error: { code: 'gemini_missing_key', message: 'No key' } })) as never })
    await expect(useVoiceStore.getState().startLive('s1')).resolves.toBe(false)
    expect(useVoiceStore.getState().liveError).toEqual({ sessionId: 's1', code: 'gemini_missing_key', message: 'No key', canUseLocal: false })
  })

  it('records a refused stop as the Live failure of the running Session, not the dictation error', async () => {
    const { api, handlers } = stubVoice({ liveStop: vi.fn(async () => ({ ok: false as const, error: { code: 'internal', message: 'boom' } })) as never })
    initVoiceSubscription()
    handlers.liveState({ sessionId: 's1', state: 'listening', provider: 'gemini' } as never)
    await useVoiceStore.getState().stopLive()
    expect(api.liveStop).toHaveBeenCalledTimes(1)
    expect(useVoiceStore.getState().liveError).toEqual({ sessionId: 's1', code: 'internal', message: 'boom', canUseLocal: false, retry: false })
    expect(useVoiceStore.getState().lastError).toBeNull()
  })

  it('shows nothing when a stop is refused with no run on screen, rather than an alert for an empty Session', async () => {
    const { api } = stubVoice({ liveStop: vi.fn(async () => ({ ok: false as const, error: { code: 'internal', message: 'boom' } })) as never })
    await useVoiceStore.getState().stopLive()
    expect(api.liveStop).toHaveBeenCalledTimes(1)
    expect(useVoiceStore.getState().liveError).toBeNull()
  })

  it('stamps a run start once, on its first non-ended state, and keeps it through the run and its end', () => {
    vi.useFakeTimers()
    const { handlers } = stubVoice()
    initVoiceSubscription()
    vi.setSystemTime(1000)
    handlers.liveState({ sessionId: 's1', state: 'preparing', provider: 'gemini' } as never)
    vi.setSystemTime(2000)
    handlers.liveState({ sessionId: 's1', state: 'connecting', provider: 'gemini' } as never)
    handlers.liveState({ sessionId: 's1', state: 'ended', provider: 'gemini' } as never)
    expect(useVoiceStore.getState().liveStartedAt).toBe(1000)
    vi.setSystemTime(3000)
    handlers.liveState({ sessionId: 's1', state: 'preparing', provider: 'gemini' } as never)
    expect(useVoiceStore.getState().liveStartedAt).toBe(3000)
  })

  it('clearLiveError drops the Live failure and leaves the dictation error alone', () => {
    useVoiceStore.setState({ liveError: liveError as never, lastError: { code: 'internal', message: 'x' } })
    useVoiceStore.getState().clearLiveError()
    expect(useVoiceStore.getState().liveError).toBeNull()
    expect(useVoiceStore.getState().lastError?.code).toBe('internal')
  })
})

describe('a shell without the voice bridge', () => {
  it('reports unavailable and every action resolves without throwing', async () => {
    vi.stubGlobal('window', { refract: {} })
    const stop = initVoiceSubscription()
    const store = useVoiceStore.getState()
    expect(useVoiceStore.getState().available).toBe(false)
    await expect(store.startRecording('s1')).resolves.toBe(false)
    await expect(store.download()).resolves.toBe(false)
    await expect(store.removeModel()).resolves.toBe(false)
    await expect(store.stopRecording()).resolves.toBeUndefined()
    await expect(store.cancelRecording()).resolves.toBeUndefined()
    expect(() => stop()).not.toThrow()
    expect(useVoiceStore.getState().activeSessionId).toBeNull()
  })
})
