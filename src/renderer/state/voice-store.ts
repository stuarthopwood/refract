import { create } from 'zustand'
import type { IpcError, RefractApi, Result } from '../../shared/ipc'
import type {
  SpeakErrorCode,
  TtsStatus,
  VoiceApi,
  VoiceDownloadProgress,
  VoiceErrorPayload,
  VoiceModelKind,
  VoiceOutcome,
  VoiceSpeakError,
  VoiceSpeakState,
  VoiceStatus,
  VoiceTranscript
} from '../../shared/ipc-voice'

/** The end of one recording: exactly one of these follows every accepted start. */
export type VoiceTerminal =
  | { seq: number; kind: 'transcript'; payload: VoiceTranscript }
  | { seq: number; kind: 'outcome'; payload: VoiceOutcome }
  | { seq: number; kind: 'error'; sessionId: string; error: IpcError }

/** The one speech error shown for a reply; a later reply starting clears it. */
export interface SpeakFailure {
  sessionId: string
  replyId: string
  code: SpeakErrorCode
  error: IpcError
}

// A refused `speak` carries whatever code the command layer raised; only these reach the speech message table.
const SPEAK_ERROR_CODES: Record<SpeakErrorCode, true> = {
  tts_model_missing: true,
  tts_model_corrupt: true,
  clip_missing: true,
  clip_invalid: true,
  audio_output_unavailable: true,
  busy: true,
  internal: true,
  'not-personal-agent': true,
  'recording-active': true,
  'replies-disabled': true
}

function speakErrorCodeOf(code: string): SpeakErrorCode {
  return Object.hasOwn(SPEAK_ERROR_CODES, code) ? (code as SpeakErrorCode) : 'internal'
}

interface VoiceState {
  /** False on a shell that ships no voice bridge; every action is then a no-op. */
  available: boolean
  status: VoiceStatus | null
  progress: VoiceDownloadProgress | null
  /** Progress of the text-to-speech model, kept apart so the speech-to-text bar is undisturbed. */
  ttsProgress: VoiceDownloadProgress | null
  /** The reply being spoken, from `voice:speakState` and the status row. */
  speaking: { sessionId: string; replyId: string } | null
  speakError: SpeakFailure | null
  /** Bumped by every stop the developer asks for (`stopSpeaking`), so the reply follower can tell it from the end of a reply; the follower's own stops do not count. */
  stopRequests: number
  /** The reply whose speech ended at the length cap; the rest of it stays on screen. Cleared when another reply starts speaking. */
  replyCapped: { sessionId: string; replyId: string } | null
  lastError: IpcError | null
  /** The model whose operation set `lastError` (a clip pick counts as the speech model), so each model panel shows only its own failure; null for a recording or an unattributed event. */
  lastErrorModel: VoiceModelKind | null
  /** The newest recording result; a consumer keys its effect on `seq`. */
  terminal: VoiceTerminal | null
  /** The Session whose recording was requested and has not ended, so a late duplicate event is dropped. */
  activeSessionId: string | null
  /** Resolves `true` once the backend accepted the start. */
  startRecording(sessionId: string): Promise<boolean>
  stopRecording(): Promise<void>
  cancelRecording(): Promise<void>
  /** Resolves `true` when the model verified. */
  download(model?: VoiceModelKind): Promise<boolean>
  cancelDownload(model?: VoiceModelKind): Promise<void>
  removeModel(model?: VoiceModelKind): Promise<boolean>
  clearError(): void
  /** Dismisses the shown speech error; the next reply is spoken as usual. */
  clearSpeakError(): void
  isSpeaking(sessionId: string): boolean
  speak(sessionId: string, replyId: string, index: number, text: string): Promise<boolean>
  stopSpeaking(): Promise<void>
  /** Stops speech without counting as a developer stop, for the reply follower's own stops. */
  stopOwnSpeech(): Promise<void>
  /** Resolves `true` when a clip was chosen and validated. */
  pickReplyClip(): Promise<boolean>
  removeReplyClip(): Promise<boolean>
  markReplyCapped(sessionId: string, replyId: string): void
  applySpeakState(payload: VoiceSpeakState): void
  applySpeakError(payload: VoiceSpeakError): void
  applyStatus(status: VoiceStatus): void
  applyDownloadProgress(progress: VoiceDownloadProgress): void
  applyTranscript(payload: VoiceTranscript): void
  applyOutcome(payload: VoiceOutcome): void
  applyError(payload: VoiceErrorPayload): void
}

/** The failure the composer's dictation alert and push-to-talk react to: a reply-voice failure (its model, or a reference clip) has its own surfaces and is never one. */
export function selectDictationError({ lastError, lastErrorModel }: Pick<VoiceState, 'lastError' | 'lastErrorModel'>): IpcError | null {
  return lastError && lastErrorModel !== 'tts' && !lastError.code.startsWith('clip_') ? lastError : null
}

/** The bridge, or null on a shell without voice (the tauri bridge always provides it). */
export function voiceApi(): VoiceApi | null {
  if (typeof window === 'undefined') return null
  return (window.refract as Partial<RefractApi> | undefined)?.voice ?? null
}

export const useVoiceStore = create<VoiceState>((set, get) => {
  let terminalSeq = 0

  // Claims the end of the active recording; false for an event whose recording already ended or never began here.
  const claimTerminal = (sessionId: string | null): boolean => {
    if (sessionId === null || get().activeSessionId !== sessionId) return false
    set({ activeSessionId: null })
    return true
  }

  // `cancelled` is the developer's own action, not a fault to show.
  const applyStatusResult = (result: Result<VoiceStatus>, model: VoiceModelKind | null = null): boolean => {
    if (result.ok) {
      get().applyStatus(result.value)
      return true
    }
    if (result.error.code !== 'cancelled') set({ lastError: result.error, lastErrorModel: model })
    return false
  }

  const recordFailure = (result: Result<unknown> | undefined, model: VoiceModelKind | null = null): void => {
    if (result && !result.ok) set({ lastError: result.error, lastErrorModel: model })
  }

  // A clip change returns the text-to-speech row alone; a status not yet loaded has nothing to patch.
  const applyTts = (tts: TtsStatus): void => {
    const { status } = get()
    if (status) set({ status: { ...status, tts }, speaking: tts.speaking })
  }

  return {
    available: voiceApi() !== null,
    status: null,
    progress: null,
    ttsProgress: null,
    speaking: null,
    speakError: null,
    stopRequests: 0,
    replyCapped: null,
    lastError: null,
    lastErrorModel: null,
    terminal: null,
    activeSessionId: null,
    startRecording: async (sessionId) => {
      const api = voiceApi()
      if (!api) return false
      set({ lastError: null, lastErrorModel: null, activeSessionId: sessionId })
      const result = await api.startRecording(sessionId)
      if (result.ok) return true
      // A refused start produces no terminal event, so the id must not linger and swallow the next recording's.
      if (get().activeSessionId === sessionId) set({ activeSessionId: null })
      set({ lastError: result.error, lastErrorModel: null })
      return false
    },
    stopRecording: async () => recordFailure(await voiceApi()?.stopRecording()),
    cancelRecording: async () => recordFailure(await voiceApi()?.cancelRecording()),
    download: async (model = 'stt') => {
      const api = voiceApi()
      if (!api) return false
      set({ lastError: null, lastErrorModel: null })
      return applyStatusResult(await api.download(model), model)
    },
    cancelDownload: async (model = 'stt') => recordFailure(await voiceApi()?.cancelDownload(model), model),
    removeModel: async (model = 'stt') => {
      const api = voiceApi()
      return api ? applyStatusResult(await api.removeModel(model), model) : false
    },
    clearError: () => set({ lastError: null, lastErrorModel: null }),
    clearSpeakError: () => set({ speakError: null }),
    isSpeaking: (sessionId) => get().speaking?.sessionId === sessionId,
    speak: async (sessionId, replyId, index, text) => {
      const api = voiceApi()
      if (!api) return false
      const result = await api.speak(sessionId, replyId, index, text)
      if (!result.ok) {
        // The backend rejected the send without a `voice:speakError`, so the refusal is shown here, once per reply.
        get().applySpeakError({ sessionId, replyId, code: speakErrorCodeOf(result.error.code), message: result.error.message })
      }
      return result.ok
    },
    stopSpeaking: async () => {
      set({ stopRequests: get().stopRequests + 1 })
      recordFailure(await voiceApi()?.stopSpeaking(), 'tts')
    },
    stopOwnSpeech: async () => recordFailure(await voiceApi()?.stopSpeaking(), 'tts'),
    pickReplyClip: async () => {
      const api = voiceApi()
      if (!api) return false
      set({ lastError: null, lastErrorModel: null })
      const result = await api.pickReplyClip()
      if (!result.ok) {
        set({ lastError: result.error, lastErrorModel: 'tts' })
        return false
      }
      if (result.value) applyTts(result.value)
      return result.value !== null
    },
    removeReplyClip: async () => {
      const api = voiceApi()
      if (!api) return false
      const result = await api.removeReplyClip()
      if (!result.ok) {
        set({ lastError: result.error, lastErrorModel: 'tts' })
        return false
      }
      applyTts(result.value)
      return true
    },
    markReplyCapped: (sessionId, replyId) => set({ replyCapped: { sessionId, replyId } }),
    applySpeakState: ({ sessionId, replyId, state }) => {
      const { speakError, replyCapped } = get()
      set({
        speaking: state === 'speaking' ? { sessionId, replyId } : null,
        speakError: speakError && speakError.replyId !== replyId ? null : speakError,
        replyCapped: replyCapped && replyCapped.replyId !== replyId && state === 'speaking' ? null : replyCapped
      })
    },
    applySpeakError: ({ sessionId, replyId, code, message }) => {
      // The backend sends at most one error per reply; a duplicate must not reset what the developer already saw.
      if (get().speakError?.replyId === replyId) return
      set({ speakError: { sessionId, replyId, code, error: { code, message } } })
    },
    applyStatus: (status) => {
      const patch: Partial<VoiceState> = { status, speaking: status.tts.speaking }
      if (status.model !== 'downloading') patch.progress = null
      if (status.tts.model !== 'downloading' && status.tts.model !== 'verifying') patch.ttsProgress = null
      // The backend is the source of truth for a recording this window did not start (a reload mid-dictation).
      if (status.recording && get().activeSessionId === null) patch.activeSessionId = status.recording.sessionId
      set(patch)
    },
    applyDownloadProgress: (progress) => set(progress.model === 'tts' ? { ttsProgress: progress } : { progress }),
    applyTranscript: (payload) => {
      if (claimTerminal(payload.sessionId)) set({ terminal: { seq: ++terminalSeq, kind: 'transcript', payload } })
    },
    applyOutcome: (payload) => {
      if (claimTerminal(payload.sessionId)) set({ terminal: { seq: ++terminalSeq, kind: 'outcome', payload } })
    },
    applyError: ({ sessionId, code, message }) => {
      const error: IpcError = { code, message }
      // An error with no recording (a failed download, a lost device) is shown, but ends nothing.
      if (sessionId === null) return set({ lastError: error, lastErrorModel: null })
      if (claimTerminal(sessionId)) set({ lastError: error, lastErrorModel: null, terminal: { seq: ++terminalSeq, kind: 'error', sessionId, error } })
    }
  }
})

/** Mirrors backend voice events into the store and loads the first status; returns the disposer. A shell without voice gets no subscription. */
export function initVoiceSubscription(): () => void {
  const api = voiceApi()
  const store = useVoiceStore
  if (!api) {
    store.setState({ available: false })
    return () => {}
  }
  store.setState({ available: true })
  const stops = [
    api.onState((status) => store.getState().applyStatus(status)),
    api.onDownloadProgress((progress) => store.getState().applyDownloadProgress(progress)),
    api.onTranscript((payload) => store.getState().applyTranscript(payload)),
    api.onOutcome((payload) => store.getState().applyOutcome(payload)),
    api.onError((payload) => store.getState().applyError(payload)),
    api.onSpeakState((payload) => store.getState().applySpeakState(payload)),
    api.onSpeakError((payload) => store.getState().applySpeakError(payload))
  ]
  void api.getStatus().then((result) => {
    if (result.ok) store.getState().applyStatus(result.value)
  })
  return () => stops.forEach((stop) => stop())
}
