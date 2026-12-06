import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceApi, VoiceStatus } from '../../shared/ipc-voice'
import { initVoiceSubscription, useVoiceStore } from './voice-store'

const idle: VoiceStatus = { model: 'ready', downloadedBytes: 10, totalBytes: 10, freeBytes: 99, recording: null, tts: { model: 'missing', downloadedBytes: 0, totalBytes: 98_337_865, freeBytes: 99, clip: null, speaking: null } }

type Handlers = Record<'state' | 'progress' | 'transcript' | 'outcome' | 'error' | 'speakState' | 'speakError', (payload: never) => void>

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
    ...overrides
  }
  vi.stubGlobal('window', { refract: { voice: api } })
  return { api, handlers }
}

const transcript = (sessionId: string, text = 'hello') => ({ sessionId, text, audioMs: 1000, inferMs: 200 })

beforeEach(() => {
  useVoiceStore.setState({ available: true, status: null, progress: null, ttsProgress: null, speaking: null, speakError: null, lastError: null, terminal: null, activeSessionId: null })
})
afterEach(() => vi.unstubAllGlobals())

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
