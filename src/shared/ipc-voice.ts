// Voice push-to-talk channels (#2500, specs/148-voice-push-to-talk-2500/contracts/voice-ipc.md).

import type { Result, Unsubscribe } from './ipc'
import type { Settings } from './model'

export const IPC_VOICE_REQUESTS = {
  GET_STATUS: 'voice.getStatus',
  DOWNLOAD: 'voice.download',
  CANCEL_DOWNLOAD: 'voice.cancelDownload',
  REMOVE_MODEL: 'voice.removeModel',
  START_RECORDING: 'voice.startRecording',
  STOP_RECORDING: 'voice.stopRecording',
  CANCEL_RECORDING: 'voice.cancelRecording',
  SET_INPUT_ENABLED: 'settings.setVoiceInputEnabled',
  SET_PUSH_TO_TALK_KEY: 'settings.setVoicePushToTalkKey',
  SET_SEND_ON_RELEASE: 'settings.setVoiceSendOnRelease'
} as const

export const IPC_VOICE_EVENTS = {
  STATE: 'voice.state',
  DOWNLOAD_PROGRESS: 'voice.downloadProgress',
  TRANSCRIPT: 'voice.transcript',
  OUTCOME: 'voice.outcome',
  ERROR: 'voice.error'
} as const

export type ModelState = 'missing' | 'downloading' | 'ready' | 'corrupt'

export type VoiceErrorCode =
  | 'model_missing'
  | 'model_corrupt'
  | 'mic_unavailable'
  | 'mic_disconnected'
  | 'mic_silent'
  | 'busy'
  | 'internal'
  | 'voice-disabled'
  | 'insufficient-space'
  | 'network'

export interface VoiceRecording {
  sessionId: string
  startedAt: number
  phase: 'listening' | 'transcribing'
}

export interface VoiceStatus {
  model: ModelState
  downloadedBytes: number
  totalBytes: number
  freeBytes: number
  recording: VoiceRecording | null
}

export interface VoiceDownloadProgress {
  file: string
  fileBytes: number
  fileTotal: number
  downloadedBytes: number
  totalBytes: number
}

export interface VoiceTranscript {
  sessionId: string
  text: string
  audioMs: number
  inferMs: number
}

export interface VoiceOutcome {
  sessionId: string
  kind: 'cancelled' | 'too-short' | 'empty'
}

export interface VoiceErrorPayload {
  sessionId: string | null
  code: VoiceErrorCode
  message: string
}

/** The setters live here rather than on `settings` so `ipc.ts` and the bridge index stay under the file cap. */
export interface VoiceApi {
  getStatus(): Promise<Result<VoiceStatus>>
  download(): Promise<Result<VoiceStatus>>
  cancelDownload(): Promise<Result<void>>
  removeModel(): Promise<Result<VoiceStatus>>
  startRecording(sessionId: string): Promise<Result<void>>
  stopRecording(): Promise<Result<void>>
  cancelRecording(): Promise<Result<void>>
  setInputEnabled(enabled: boolean): Promise<Result<Settings>>
  setPushToTalkKey(chord: string): Promise<Result<Settings>>
  setSendOnRelease(enabled: boolean): Promise<Result<Settings>>
  onState(handler: (payload: VoiceStatus) => void): Unsubscribe
  onDownloadProgress(handler: (payload: VoiceDownloadProgress) => void): Unsubscribe
  onTranscript(handler: (payload: VoiceTranscript) => void): Unsubscribe
  onOutcome(handler: (payload: VoiceOutcome) => void): Unsubscribe
  onError(handler: (payload: VoiceErrorPayload) => void): Unsubscribe
}

declare module './ipc' {
  interface RefractApi {
    voice: VoiceApi
  }
}
