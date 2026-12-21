// Voice channels: push-to-talk (#2500, specs/148-voice-push-to-talk-2500/contracts/voice-ipc.md) and spoken replies (#2502, specs/149-voice-spoken-replies-2502/contracts/voice-ipc-v2.md).

import type { Result, Unsubscribe } from './ipc'
import type { GeminiErrorCode, GeminiModelList, GeminiThinkingLevel, Settings, VoiceMode, VoiceProvider, VoiceRecordingStyle } from './model'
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
  SET_RECORDING_STYLE: 'settings.setVoiceRecordingStyle',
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
  LIVE_START: 'voice.liveStart',
  LIVE_STOP: 'voice.liveStop',
  SET_LIVE_VOICE: 'settings.setVoiceLiveVoice',
  SET_LIVE_FALLBACK_VOICE: 'settings.setVoiceLiveFallbackVoice'
} as const

export const IPC_VOICE_EVENTS = {
  STATE: 'voice:state',
  DOWNLOAD_PROGRESS: 'voice:downloadProgress',
  TRANSCRIPT: 'voice:transcript',
  OUTCOME: 'voice:outcome',
  ERROR: 'voice:error',
  SPEAK_STATE: 'voice:speakState',
  SPEAK_ERROR: 'voice:speakError',
  GEMINI_ERROR: 'voice-gemini-error',
  LIVE_STATE: 'voice:liveState',
  LIVE_ERROR: 'voice:liveError',
  LIVE_NOTICE: 'voice:liveNotice',
  TURN_ADDED: 'voice:turnAdded',
  DELEGATE_SENT: 'voice:delegateSent'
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

/** Why a Live conversation ended; `idle-timeout` and `limit` also arrive as a `voice:liveNotice`. */
export type LiveEndReason = 'user' | 'toggle-off' | 'session-stopped' | 'idle-timeout' | 'model-removed' | 'limit' | 'error'

export type LivePhase = 'preparing' | 'connecting' | 'reconnecting' | 'listening' | 'thinking-tool' | 'ended'

/** `provider` is the engine in force, so a "Use local this time" start reads `local` while Gemini stays the saved choice. */
export interface VoiceLiveState {
  sessionId: string
  state: LivePhase
  provider: VoiceProvider
  bargeIn?: 'voice' | 'key'
  reason?: LiveEndReason
  fallback?: 'echo-loop' | 'no-echo-canceller'
}

export type LiveErrorCode = GeminiErrorCode | 'gemini_voice_rejected' | 'live_local_unavailable' | 'live_agent_gone'

export interface VoiceLiveError {
  sessionId: string
  code: LiveErrorCode
  message: string
  /** True only when the local Live engine can start; it gates "Use local this time". */
  canUseLocal: boolean
  /** The Live model that failed; absent when the failure was raised before any connection was tried. */
  model?: string
  /** The HTTP status or WebSocket close code Google gave; absent when none was. */
  status?: number
  /** The body's `error.message`, or the plain text of a non-JSON body or close reason, with the key and URLs removed and cut to 200 characters; absent when none was given. */
  reason?: string
}

/** `playback-dropped` is a warning during a run; the other kinds end it. */
export interface VoiceLiveNotice {
  sessionId: string
  kind: 'idle-timeout' | 'limit' | 'playback-dropped'
  message: string
}

/** One spoken turn of a Live conversation, as the backend stores it; `at` is milliseconds since the epoch. */
export interface VoiceTurn {
  id: string
  liveSessionId: string
  role: 'user' | 'model'
  text: string
  at: number
}

export interface VoiceTurnAdded {
  sessionId: string
  turn: VoiceTurn
}

/** `ask_personal_agent` forwarded this user message, so the renderer marks it "via Gemini Live". */
export interface VoiceDelegateSent {
  sessionId: string
  messageId: string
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
  setRecordingStyle(style: VoiceRecordingStyle): Promise<Result<Settings>>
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
  /** Plays the fixed sample through the Replies path; the backend always plays the saved main voice, so `voiceId` does not choose the voice. */
  geminiAudition(voiceId: string | null): Promise<Result<{ replyId: string }>>
  /** A prebuilt voice name or the id of a saved custom voice, shared by Live, Spoken replies and Play sample. */
  setVoiceLiveVoice(voice: string): Promise<Result<Settings>>
  /** The prebuilt voice Live uses while the main voice is custom; refused as `gemini_voice_rejected` for a custom id and `gemini_voice_list_not_loaded` before the list is fetched. */
  setVoiceLiveFallbackVoice(voice: string): Promise<Result<Settings>>
  /** `localOnce` resolves Replies to Local for this reply only; the saved provider never changes. */
  speak(sessionId: string, replyId: string, index: number, text: string, localOnce?: boolean): Promise<Result<void>>
  /** Resolves once the backend accepted the start; a refusal is the request error, a Gemini connection failure a `voice:liveError`. */
  liveStart(sessionId: string, options?: { localOnce?: boolean }): Promise<Result<void>>
  liveStop(): Promise<Result<void>>
  /** Stops all speech; with a `replyId` the host stops only that reply, if it is the one playing or pending, and otherwise does nothing. */
  stopSpeaking(replyId?: string): Promise<Result<void>>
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
  onLiveState(handler: (payload: VoiceLiveState) => void): Unsubscribe
  onLiveError(handler: (payload: VoiceLiveError) => void): Unsubscribe
  onLiveNotice(handler: (payload: VoiceLiveNotice) => void): Unsubscribe
  onTurnAdded(handler: (payload: VoiceTurnAdded) => void): Unsubscribe
  onDelegateSent(handler: (payload: VoiceDelegateSent) => void): Unsubscribe
}

declare module './ipc' {
  interface RefractApi {
    voice: VoiceApi
  }
}
