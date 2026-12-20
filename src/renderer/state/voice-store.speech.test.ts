// Spoken replies in the voice store: speak state and errors, the text-to-speech download kept apart from speech-to-text.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcError } from '../../shared/ipc'
import type { TtsStatus, VoiceApi, VoiceStatus } from '../../shared/ipc-voice'
import { useVoiceGeminiStore } from './voice-gemini-store'
import { initVoiceSubscription, selectDictationError, useVoiceStore } from './voice-store'

const tts: TtsStatus = { model: 'ready', downloadedBytes: 98, totalBytes: 98, freeBytes: 9, clip: { name: 'me.wav', bytes: 5 }, speaking: null }
const idle: VoiceStatus = { model: 'ready', downloadedBytes: 10, totalBytes: 10, freeBytes: 99, recording: null, tts }

type Handlers = Record<'state' | 'progress' | 'speakState' | 'speakError' | 'geminiError', (payload: never) => void>

function stubVoice(overrides: Partial<VoiceApi> = {}) {
  const handlers = {} as Handlers
  const subscribe = (name: string) => (handler: (payload: never) => void) => {
    handlers[name as keyof Handlers] = handler
    return () => {}
  }
  const api = {
    getStatus: vi.fn(async () => ({ ok: true, value: idle })),
    download: vi.fn(async () => ({ ok: true, value: idle })),
    cancelDownload: vi.fn(async () => ({ ok: true, value: undefined })),
    removeModel: vi.fn(async () => ({ ok: true, value: idle })),
    speak: vi.fn(async () => ({ ok: true, value: undefined })),
    stopSpeaking: vi.fn(async () => ({ ok: true, value: undefined })),
    pickReplyClip: vi.fn(async () => ({ ok: true, value: tts })),
    removeReplyClip: vi.fn(async () => ({ ok: true, value: { ...tts, clip: null } })),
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
    ...overrides
  }
  vi.stubGlobal('window', { refract: { voice: api } })
  return { api, handlers }
}

const speakError = (replyId: string, code = 'busy') => ({ sessionId: 's1', replyId, code, message: 'try again' }) as never

beforeEach(() => {
  useVoiceStore.setState({ available: true, status: null, progress: null, ttsProgress: null, speaking: null, speakError: null, lastError: null })
  useVoiceGeminiStore.setState(useVoiceGeminiStore.getInitialState(), true)
})
afterEach(() => vi.unstubAllGlobals())

describe('text-to-speech progress', () => {
  it('keeps the model it belongs to apart so one bar never moves the other', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.progress({ model: 'stt', file: 'a', fileBytes: 1, fileTotal: 2, downloadedBytes: 1, totalBytes: 2 } as never)
    handlers.progress({ model: 'tts', file: 'b', fileBytes: 5, fileTotal: 9, downloadedBytes: 5, totalBytes: 9 } as never)
    expect(useVoiceStore.getState().progress?.downloadedBytes).toBe(1)
    expect(useVoiceStore.getState().ttsProgress?.downloadedBytes).toBe(5)
  })

  it('clears only the finished model progress when a status arrives', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.progress({ model: 'stt', file: 'a', fileBytes: 1, fileTotal: 2, downloadedBytes: 1, totalBytes: 2 } as never)
    handlers.progress({ model: 'tts', file: 'b', fileBytes: 5, fileTotal: 9, downloadedBytes: 5, totalBytes: 9 } as never)
    handlers.state({ ...idle, model: 'downloading', tts: { ...tts, model: 'ready' } } as never)
    expect(useVoiceStore.getState().progress).not.toBeNull()
    expect(useVoiceStore.getState().ttsProgress).toBeNull()
  })

  it('downloads the model it is asked for and defaults to speech-to-text', async () => {
    const { api } = stubVoice()
    await useVoiceStore.getState().download('tts')
    await useVoiceStore.getState().download()
    expect(vi.mocked(api.download).mock.calls).toEqual([['tts'], ['stt']])
  })
})

describe('speak state and errors', () => {
  it('drives isSpeaking from the status row and from voice:speakState', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.state({ ...idle, tts: { ...tts, speaking: { sessionId: 's1', replyId: 'r1' } } } as never)
    expect(useVoiceStore.getState().isSpeaking('s1')).toBe(true)
    expect(useVoiceStore.getState().isSpeaking('s2')).toBe(false)
    handlers.speakState({ sessionId: 's1', replyId: 'r1', state: 'idle' } as never)
    expect(useVoiceStore.getState().isSpeaking('s1')).toBe(false)
  })

  it('shows one error per reply and ignores a second for the same reply', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.speakError(speakError('r1', 'busy'))
    handlers.speakError(speakError('r1', 'internal'))
    expect(useVoiceStore.getState().speakError?.code).toBe('busy')
  })

  it('keeps the error through its own reply going idle and clears it when the next reply starts', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.speakError(speakError('r1'))
    handlers.speakState({ sessionId: 's1', replyId: 'r1', state: 'idle' } as never)
    expect(useVoiceStore.getState().speakError).not.toBeNull()
    handlers.speakState({ sessionId: 's1', replyId: 'r2', state: 'speaking' } as never)
    expect(useVoiceStore.getState().speakError).toBeNull()
  })

  it('surfaces a refused send as that reply\'s single error', async () => {
    const error = { code: 'tts_model_missing', message: 'no model' }
    stubVoice({ speak: vi.fn(async () => ({ ok: false, error })) as never })
    await expect(useVoiceStore.getState().speak('s1', 'r1', 0, 'Hi.')).resolves.toBe(false)
    expect(useVoiceStore.getState().speakError).toMatchObject({ replyId: 'r1', code: 'tts_model_missing' })
  })

  it.each(['invalid-argument', 'settings-write-failed', 'something-new'])('shows a refused send with the unlisted code %s as internal', async (code) => {
    stubVoice({ speak: vi.fn(async () => ({ ok: false, error: { code, message: 'nope' } })) as never })
    await useVoiceStore.getState().speak('s1', 'r1', 0, 'Hi.')
    expect(useVoiceStore.getState().speakError).toMatchObject({ replyId: 'r1', code: 'internal', error: { code: 'internal', message: 'nope' } })
  })

  it.each(['recording-active', 'replies-disabled', 'not-personal-agent', 'busy'])('keeps the listed code %s', async (code) => {
    stubVoice({ speak: vi.fn(async () => ({ ok: false, error: { code, message: 'nope' } })) as never })
    await useVoiceStore.getState().speak('s1', 'r1', 0, 'Hi.')
    expect(useVoiceStore.getState().speakError?.code).toBe(code)
  })
})

describe('Gemini spoken-reply failures (#2932, FR-E2, FR-E4)', () => {
  const failure = (replyId = 'r1', code = 'gemini_rate_limited') => ({ mode: 'replies', code, message: 'quota', replyId, text: 'Hello there.' }) as never

  it('a_reply_failure_event_fills_the_newest_reply_error_slot_with_the_session_it_was_spoken_in', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().speak('s9', 'r1', 2, 'Hello there.')
    handlers.geminiError(failure())
    expect(useVoiceStore.getState().speakError).toEqual({
      sessionId: 's9', replyId: 'r1', code: 'gemini_rate_limited', error: { code: 'gemini_rate_limited', message: 'quota' }, retry: { index: 2, text: 'Hello there.' }
    })
  })

  it('a_reply_failure_keeps_the_model_status_and_reason_the_event_carried', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().speak('s9', 'r1', 2, 'Hello there.')
    handlers.geminiError({ mode: 'replies', code: 'gemini_error', message: 'refused', replyId: 'r1', model: 'gemini-3.1-flash-tts-preview', status: 400, reason: 'Voice not allowed' } as never)
    expect(useVoiceStore.getState().speakError?.error).toEqual({ code: 'gemini_error', message: 'refused', model: 'gemini-3.1-flash-tts-preview', status: 400, reason: 'Voice not allowed' })
  })

  it('a_reply_failure_without_detail_has_no_detail_keys', async () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError(failure())
    expect(Object.keys(useVoiceStore.getState().speakError?.error ?? {})).toEqual(['code', 'message'])
  })

  it('a_dictation_failure_keeps_the_model_status_and_reason_the_event_carried', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError({ mode: 'dictation', code: 'gemini_error', message: 'refused', model: 'gemini-3-flash', status: 503, reason: 'overloaded' } as never)
    expect(useVoiceStore.getState().lastError).toEqual({ code: 'gemini_error', message: 'refused', model: 'gemini-3-flash', status: 503, reason: 'overloaded' })
  })

  it('a_dictation_failure_without_detail_has_no_detail_keys', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError({ mode: 'dictation', code: 'gemini_offline', message: 'x' } as never)
    expect(Object.keys(useVoiceStore.getState().lastError ?? {})).toEqual(['code', 'message'])
  })

  it('a_failure_for_a_reply_that_was_not_the_last_accepted_speak_carries_no_retry', async () => {
    const { api, handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().speak('s9', 'r1', 2, 'Hello there.')
    handlers.geminiError(failure('r-other'))
    const shown = useVoiceStore.getState().speakError
    expect(shown).toMatchObject({ replyId: 'r-other', code: 'gemini_rate_limited' })
    expect(shown?.retry).toBeUndefined()
    vi.mocked(api.speak).mockClear()
    await expect(useVoiceStore.getState().speakLocalOnce()).resolves.toBe(false)
    expect(api.speak).not.toHaveBeenCalled()
  })

  it('a_second_failure_for_the_same_reply_does_not_reset_what_the_developer_saw', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError(failure('r1', 'gemini_offline'))
    handlers.geminiError(failure('r1', 'gemini_error'))
    expect(useVoiceStore.getState().speakError?.code).toBe('gemini_offline')
  })

  it('a_dictation_event_never_touches_the_reply_slot', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError({ mode: 'dictation', code: 'gemini_offline', message: 'x' } as never)
    expect(useVoiceStore.getState().speakError).toBeNull()
  })

  it('a_sample_failure_event_lands_in_the_audition_error_and_never_the_reply_slot', () => {
    const { handlers } = stubVoice()
    initVoiceSubscription()
    handlers.geminiError({ mode: 'replies', code: 'gemini_error', message: 'refused', replyId: 'audition-7', text: 'Sample', model: 'gemini-3.1-flash-tts-preview', status: 400, reason: 'Voice not allowed' } as never)
    expect(useVoiceGeminiStore.getState().auditionError).toEqual({ code: 'gemini_error', message: 'refused', model: 'gemini-3.1-flash-tts-preview', status: 400, reason: 'Voice not allowed' })
    expect(useVoiceStore.getState().speakError).toBeNull()
  })

  it('use_local_this_time_says_that_reply_again_with_local_only_and_clears_the_error', async () => {
    const { api, handlers } = stubVoice()
    initVoiceSubscription()
    await useVoiceStore.getState().speak('s9', 'r1', 2, 'Hello there.')
    handlers.geminiError(failure())
    await expect(useVoiceStore.getState().speakLocalOnce()).resolves.toBe(true)
    expect(api.speak).toHaveBeenLastCalledWith('s9', 'r1', 2, 'Hello there.', true)
    expect(useVoiceStore.getState().speakError).toBeNull()
  })

  it('use_local_this_time_does_nothing_without_a_failed_gemini_reply', async () => {
    const { api } = stubVoice()
    await expect(useVoiceStore.getState().speakLocalOnce()).resolves.toBe(false)
    expect(api.speak).not.toHaveBeenCalled()
  })

  it('a_refused_gemini_speak_gets_the_same_retry_and_the_next_speak_is_normal', async () => {
    const error = { code: 'gemini_missing_key', message: 'no key' }
    const speak = vi.fn().mockResolvedValueOnce({ ok: false, error }).mockResolvedValueOnce({ ok: true, value: undefined })
    stubVoice({ speak: speak as never })
    await useVoiceStore.getState().speak('s1', 'r1', 0, 'Hi.')
    expect(useVoiceStore.getState().speakError).toMatchObject({ code: 'gemini_missing_key', retry: { index: 0, text: 'Hi.' } })
    await useVoiceStore.getState().speakLocalOnce()
    expect(speak).toHaveBeenLastCalledWith('s1', 'r1', 0, 'Hi.', true)
  })

  it('the_replies_one_shot_flag_applies_to_the_next_speak_only', async () => {
    const speak = vi.fn(async () => ({ ok: true, value: undefined }))
    stubVoice({ speak: speak as never })
    useVoiceGeminiStore.getState().useLocalThisTime('replies')
    await useVoiceStore.getState().speak('s1', 'r1', 0, 'One.')
    await useVoiceStore.getState().speak('s1', 'r1', 1, 'Two.')
    expect(speak.mock.calls).toEqual([['s1', 'r1', 0, 'One.', true], ['s1', 'r1', 1, 'Two.']])
  })
})

describe('selectDictationError', () => {
  const error: IpcError = { code: 'mic_silent', message: 'quiet' }

  it('passes a speech-to-text or recording error through', () => {
    expect(selectDictationError({ lastError: error, lastErrorModel: null })).toBe(error)
    expect(selectDictationError({ lastError: error, lastErrorModel: 'stt' })).toBe(error)
  })

  it('hides a reply-voice error: one attributed to the text-to-speech model, or a reference clip refusal', () => {
    expect(selectDictationError({ lastError: { code: 'tts_model_missing', message: 'x' }, lastErrorModel: 'tts' })).toBeNull()
    expect(selectDictationError({ lastError: { code: 'clip_invalid', message: 'x' }, lastErrorModel: null })).toBeNull()
  })

  it('is null without an error', () => {
    expect(selectDictationError({ lastError: null, lastErrorModel: null })).toBeNull()
  })
})

describe('reply clip', () => {
  it('patches the status row with the picked clip and leaves it on a cancelled dialog', async () => {
    stubVoice({ pickReplyClip: vi.fn(async () => ({ ok: true, value: null })) as never })
    useVoiceStore.setState({ status: { ...idle, tts: { ...tts, clip: null } } })
    await expect(useVoiceStore.getState().pickReplyClip()).resolves.toBe(false)
    expect(useVoiceStore.getState().status?.tts.clip).toBeNull()
    stubVoice()
    await expect(useVoiceStore.getState().pickReplyClip()).resolves.toBe(true)
    expect(useVoiceStore.getState().status?.tts.clip?.name).toBe('me.wav')
  })

  it('keeps the previous clip and records the reason on clip_invalid', async () => {
    stubVoice({ pickReplyClip: vi.fn(async () => ({ ok: false, error: { code: 'clip_invalid', message: 'too short' } })) as never })
    useVoiceStore.setState({ status: idle })
    await expect(useVoiceStore.getState().pickReplyClip()).resolves.toBe(false)
    expect(useVoiceStore.getState().status?.tts.clip?.name).toBe('me.wav')
    expect(useVoiceStore.getState().lastError?.code).toBe('clip_invalid')
  })

  it('removing the clip clears it from the status', async () => {
    stubVoice()
    useVoiceStore.setState({ status: idle })
    await useVoiceStore.getState().removeReplyClip()
    expect(useVoiceStore.getState().status?.tts.clip).toBeNull()
  })
})

describe('a shell without the voice bridge', () => {
  it('resolves every speech action without throwing', async () => {
    vi.stubGlobal('window', { refract: {} })
    const store = useVoiceStore.getState()
    await expect(store.speak('s1', 'r1', 0, 'Hi.')).resolves.toBe(false)
    await expect(store.pickReplyClip()).resolves.toBe(false)
    await expect(store.removeReplyClip()).resolves.toBe(false)
    await expect(store.stopSpeaking()).resolves.toBeUndefined()
    expect(store.isSpeaking('s1')).toBe(false)
  })
})
