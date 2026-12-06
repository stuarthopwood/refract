import { create } from 'zustand'
import type { IpcError, RefractApi, Result } from '../../shared/ipc'
import type {
  VoiceApi,
  VoiceDownloadProgress,
  VoiceErrorPayload,
  VoiceOutcome,
  VoiceStatus,
  VoiceTranscript
} from '../../shared/ipc-voice'

/** The end of one recording: exactly one of these follows every accepted start. */
export type VoiceTerminal =
  | { seq: number; kind: 'transcript'; payload: VoiceTranscript }
  | { seq: number; kind: 'outcome'; payload: VoiceOutcome }
  | { seq: number; kind: 'error'; sessionId: string; error: IpcError }

interface VoiceState {
  /** False on a shell that ships no voice bridge; every action is then a no-op. */
  available: boolean
  status: VoiceStatus | null
  progress: VoiceDownloadProgress | null
  lastError: IpcError | null
  /** The newest recording result; a consumer keys its effect on `seq`. */
  terminal: VoiceTerminal | null
  /** The Session whose recording was requested and has not ended, so a late duplicate event is dropped. */
  activeSessionId: string | null
  /** Resolves `true` once the backend accepted the start. */
  startRecording(sessionId: string): Promise<boolean>
  stopRecording(): Promise<void>
  cancelRecording(): Promise<void>
  /** Resolves `true` when the model verified. */
  download(): Promise<boolean>
  cancelDownload(): Promise<void>
  removeModel(): Promise<boolean>
  clearError(): void
  applyStatus(status: VoiceStatus): void
  applyDownloadProgress(progress: VoiceDownloadProgress): void
  applyTranscript(payload: VoiceTranscript): void
  applyOutcome(payload: VoiceOutcome): void
  applyError(payload: VoiceErrorPayload): void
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
  const applyStatusResult = (result: Result<VoiceStatus>): boolean => {
    if (result.ok) {
      get().applyStatus(result.value)
      return true
    }
    if (result.error.code !== 'cancelled') set({ lastError: result.error })
    return false
  }

  const recordFailure = (result: Result<unknown> | undefined): void => {
    if (result && !result.ok) set({ lastError: result.error })
  }

  return {
    available: voiceApi() !== null,
    status: null,
    progress: null,
    lastError: null,
    terminal: null,
    activeSessionId: null,
    startRecording: async (sessionId) => {
      const api = voiceApi()
      if (!api) return false
      set({ lastError: null, activeSessionId: sessionId })
      const result = await api.startRecording(sessionId)
      if (result.ok) return true
      // A refused start produces no terminal event, so the id must not linger and swallow the next recording's.
      if (get().activeSessionId === sessionId) set({ activeSessionId: null })
      set({ lastError: result.error })
      return false
    },
    stopRecording: async () => recordFailure(await voiceApi()?.stopRecording()),
    cancelRecording: async () => recordFailure(await voiceApi()?.cancelRecording()),
    download: async () => {
      const api = voiceApi()
      if (!api) return false
      set({ lastError: null })
      return applyStatusResult(await api.download())
    },
    cancelDownload: async () => recordFailure(await voiceApi()?.cancelDownload()),
    removeModel: async () => {
      const api = voiceApi()
      return api ? applyStatusResult(await api.removeModel()) : false
    },
    clearError: () => set({ lastError: null }),
    applyStatus: (status) => {
      const patch: Partial<VoiceState> = { status }
      if (status.model !== 'downloading') patch.progress = null
      // The backend is the source of truth for a recording this window did not start (a reload mid-dictation).
      if (status.recording && get().activeSessionId === null) patch.activeSessionId = status.recording.sessionId
      set(patch)
    },
    applyDownloadProgress: (progress) => set({ progress }),
    applyTranscript: (payload) => {
      if (claimTerminal(payload.sessionId)) set({ terminal: { seq: ++terminalSeq, kind: 'transcript', payload } })
    },
    applyOutcome: (payload) => {
      if (claimTerminal(payload.sessionId)) set({ terminal: { seq: ++terminalSeq, kind: 'outcome', payload } })
    },
    applyError: ({ sessionId, code, message }) => {
      const error: IpcError = { code, message }
      // An error with no recording (a failed download, a lost device) is shown, but ends nothing.
      if (sessionId === null) return set({ lastError: error })
      if (claimTerminal(sessionId)) set({ lastError: error, terminal: { seq: ++terminalSeq, kind: 'error', sessionId, error } })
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
    api.onError((payload) => store.getState().applyError(payload))
  ]
  void api.getStatus().then((result) => {
    if (result.ok) store.getState().applyStatus(result.value)
  })
  return () => stops.forEach((stop) => stop())
}
