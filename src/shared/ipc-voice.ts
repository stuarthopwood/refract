// Voice channels: push-to-talk (#2500, specs/148-voice-push-to-talk-2500/contracts/voice-ipc.md) and spoken replies (#2502, specs/149-voice-spoken-replies-2502/contracts/voice-ipc-v2.md).

import type { Result, Unsubscribe } from './ipc'
import type { GeminiModelList, GeminiThinkingLevel, Settings, VoiceMode, VoiceProvider } from './model'
import type { GeminiVoice, GeminiVoiceErrorEvent } from './gemini-voice'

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
  SET_SEND_ON_RELEASE: 'settings.setVoiceSendOnRelease',
  SPEAK: 'voice.speak',
  STOP_SPEAKING: 'voice.stopSpeaking',
  PICK_REPLY_CLIP: 'voice.pickReplyClip',
  REMOVE_REPLY_CLIP: 'voice.removeReplyClip',
  SET_REPLIES_ENABLED: 'settings.setVoiceRepliesEnabled',
  GEMINI_KEY_STATUS: 'voice.gemini.keyStatus',
  GEMINI_SET_KEY: 'voice.gemini.setKey',
  GEMINI_CLEAR_KEY: 'voice.gemini.clearKey',
  GEMINI_LIST_MODELS: 'voice.gemini.listModels',
  GEMINI_RESOLVE_PROVIDER: 'voice.gemini.resolveProvider',
  SET_PROVIDER: 'settings.setVoiceProvider',
  SET_MODEL: 'settings.setVoiceModel',
  SET_THINKING_LEVEL: 'settings.setVoiceThinkingLevel',
  SET_PERSONA: 'settings.setVoicePersona',
  GEMINI_LIST_VOICES: 'voice.gemini.listVoices',
  GEMINI_ADD_CUSTOM_VOICE: 'voice.gemini.addCustomVoice',
  GEMINI_REMOVE_CUSTOM_VOICE: 'voice.gemini.removeCustomVoice',
  GEMINI_CHECK_CUSTOM_VOICES: 'voice.gemini.checkCustomVoices',
  GEMINI_AUDITION: 'voice.gemini.audition',
  SET_REPLIES_GEMINI_VOICE: 'settings.setVoiceRepliesGeminiVoice'
} as const

export const IPC_VOICE_EVENTS = {
  STATE: 'voice:state',
  DOWNLOAD_PROGRESS: 'voice:downloadProgress',
  TRANSCRIPT: 'voice:transcript',
  OUTCOME: 'voice:outcome',
  ERROR: 'voice:error',
  SPEAK_STATE: 'voice:speakState',
  SPEAK_ERROR: 'voice:speakError',
  GEMINI_ERROR: 'voice-gemini-error'
} as const

export type ModelState = 'missing' | 'downloading' | 'ready' | 'corrupt'

/** Which model a download, cancel or removal addresses; the speech-to-text model is the default. */
export type VoiceModelKind = 'stt' | 'tts'

export type TtsModelState = ModelState | 'verifying'

export interface TtsStatus {
  model: TtsModelState
  downloadedBytes: number
  totalBytes: number
  freeBytes: number
  clip: { name: string; bytes: number } | null
  speaking: { sessionId: string; replyId: string } | null
}

export type SpeakErrorCode =
  | 'tts_model_missing'
  | 'tts_model_corrupt'
  | 'clip_missing'
  | 'clip_invalid'
  | 'audio_output_unavailable'
  | 'busy'
  | 'internal'
  | 'not-personal-agent'
  | 'recording-active'
  | 'replies-disabled'

export interface VoiceSpeakState {
  sessionId: string
  replyId: string
  state: 'speaking' | 'idle'
}

export interface VoiceSpeakError {
  sessionId: string
  replyId: string
  code: SpeakErrorCode
  message: string
}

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
  tts: TtsStatus
}

export interface VoiceDownloadProgress {
  model: VoiceModelKind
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
  download(model?: VoiceModelKind): Promise<Result<VoiceStatus>>
  cancelDownload(model?: VoiceModelKind): Promise<Result<void>>
  removeModel(model?: VoiceModelKind): Promise<Result<VoiceStatus>>
  /** `localOnce` resolves Dictation to Local for this recording only; the saved provider never changes. */
  startRecording(sessionId: string, localOnce?: boolean): Promise<Result<void>>
  stopRecording(): Promise<Result<void>>
  cancelRecording(): Promise<Result<void>>
  setInputEnabled(enabled: boolean): Promise<Result<Settings>>
  setPushToTalkKey(chord: string): Promise<Result<Settings>>
  setSendOnRelease(enabled: boolean): Promise<Result<Settings>>
  setRepliesEnabled(enabled: boolean): Promise<Result<Settings>>
  geminiKeyStatus(): Promise<Result<{ set: boolean }>>
  geminiSetKey(key: string): Promise<Result<{ set: true }>>
  geminiClearKey(): Promise<Result<{ set: false }>>
  geminiListModels(mode: VoiceMode): Promise<Result<GeminiModelList>>
  geminiResolveProvider(mode: VoiceMode, localOnce: boolean): Promise<Result<{ provider: VoiceProvider }>>
  setProvider(mode: VoiceMode, provider: VoiceProvider | null): Promise<Result<Settings>>
  setModel(mode: VoiceMode, model: string | null): Promise<Result<Settings>>
  setThinkingLevel(level: GeminiThinkingLevel): Promise<Result<Settings>>
  setPersona(persona: string): Promise<Result<Settings>>
  geminiListVoices(): Promise<Result<{ voices: GeminiVoice[] }>>
  geminiAddCustomVoice(id: string, displayName: string): Promise<Result<Settings>>
  geminiRemoveCustomVoice(id: string): Promise<Result<Settings>>
  geminiCheckCustomVoices(): Promise<Result<Settings>>
  /** Plays the fixed sample through the Replies path; `null` is the default voice. */
  geminiAudition(voiceId: string | null): Promise<Result<{ replyId: string }>>
  /** `null` clears the choice; the value is a prebuilt voice name or the id of a saved custom voice. */
  setRepliesGeminiVoice(voiceId: string | null): Promise<Result<Settings>>
  /** `localOnce` resolves Replies to Local for this reply only; the saved provider never changes. */
  speak(sessionId: string, replyId: string, index: number, text: string, localOnce?: boolean): Promise<Result<void>>
  stopSpeaking(): Promise<Result<void>>
  /** `null` when the dialog was cancelled. */
  pickReplyClip(): Promise<Result<TtsStatus | null>>
  removeReplyClip(): Promise<Result<TtsStatus>>
  onState(handler: (payload: VoiceStatus) => void): Unsubscribe
  onDownloadProgress(handler: (payload: VoiceDownloadProgress) => void): Unsubscribe
  onTranscript(handler: (payload: VoiceTranscript) => void): Unsubscribe
  onOutcome(handler: (payload: VoiceOutcome) => void): Unsubscribe
  onError(handler: (payload: VoiceErrorPayload) => void): Unsubscribe
  onSpeakState(handler: (payload: VoiceSpeakState) => void): Unsubscribe
  onSpeakError(handler: (payload: VoiceSpeakError) => void): Unsubscribe
  onGeminiError(handler: (payload: GeminiVoiceErrorEvent) => void): Unsubscribe
}

declare module './ipc' {
  interface RefractApi {
    voice: VoiceApi
  }
}
