import type { Result, Unsubscribe } from '../shared/ipc'
import { IPC_VOICE_EVENTS, IPC_VOICE_REQUESTS } from '../shared/ipc-voice'
import type {
  VoiceApi,
  VoiceDownloadProgress,
  VoiceErrorPayload,
  VoiceOutcome,
  VoiceSpeakError,
  VoiceSpeakState,
  TtsStatus,
  VoiceStatus,
  VoiceDelegateSent,
  VoiceLiveError,
  VoiceLiveNotice,
  VoiceLiveState,
  VoiceTranscript,
  VoiceTurnAdded
} from '../shared/ipc-voice'

export function voiceBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>,
  on: <T>(channel: string, handler: (payload: T) => void) => Unsubscribe
): VoiceApi {
  return {
    getStatus: () => request<VoiceStatus>(IPC_VOICE_REQUESTS.GET_STATUS),
    download: (model = 'stt') => request<VoiceStatus>(IPC_VOICE_REQUESTS.DOWNLOAD, { model }),
    cancelDownload: (model = 'stt') => request<void>(IPC_VOICE_REQUESTS.CANCEL_DOWNLOAD, { model }),
    removeModel: (model = 'stt') => request<VoiceStatus>(IPC_VOICE_REQUESTS.REMOVE_MODEL, { model }),
    startRecording: (sessionId, localOnce) => request<void>(IPC_VOICE_REQUESTS.START_RECORDING, localOnce ? { sessionId, localOnce } : { sessionId }),
    stopRecording: () => request<void>(IPC_VOICE_REQUESTS.STOP_RECORDING),
    cancelRecording: () => request<void>(IPC_VOICE_REQUESTS.CANCEL_RECORDING),
    setInputEnabled: (enabled) => request(IPC_VOICE_REQUESTS.SET_INPUT_ENABLED, { enabled }),
    setPushToTalkKey: (chord) => request(IPC_VOICE_REQUESTS.SET_PUSH_TO_TALK_KEY, { chord }),
    setSendOnRelease: (enabled) => request(IPC_VOICE_REQUESTS.SET_SEND_ON_RELEASE, { enabled }),
    setRecordingStyle: (style) => request(IPC_VOICE_REQUESTS.SET_RECORDING_STYLE, { style }),
    setRepliesEnabled: (enabled) => request(IPC_VOICE_REQUESTS.SET_REPLIES_ENABLED, { enabled }),
    geminiKeyStatus: () => request(IPC_VOICE_REQUESTS.GEMINI_KEY_STATUS, {}),
    geminiSetKey: (key) => request(IPC_VOICE_REQUESTS.GEMINI_SET_KEY, { key }),
    geminiClearKey: () => request(IPC_VOICE_REQUESTS.GEMINI_CLEAR_KEY, {}),
    geminiListModels: (mode) => request(IPC_VOICE_REQUESTS.GEMINI_LIST_MODELS, { mode }),
    geminiResolveProvider: (mode, localOnce) => request(IPC_VOICE_REQUESTS.GEMINI_RESOLVE_PROVIDER, { mode, localOnce }),
    setProvider: (mode, provider) => request(IPC_VOICE_REQUESTS.SET_PROVIDER, { mode, provider }),
    setModel: (mode, model) => request(IPC_VOICE_REQUESTS.SET_MODEL, { mode, model }),
    setThinkingLevel: (level) => request(IPC_VOICE_REQUESTS.SET_THINKING_LEVEL, { level }),
    setPersona: (persona) => request(IPC_VOICE_REQUESTS.SET_PERSONA, { persona }),
    geminiListVoices: () => request(IPC_VOICE_REQUESTS.GEMINI_LIST_VOICES, {}),
    geminiAddCustomVoice: (id, displayName) => request(IPC_VOICE_REQUESTS.GEMINI_ADD_CUSTOM_VOICE, { id, displayName }),
    geminiRemoveCustomVoice: (id) => request(IPC_VOICE_REQUESTS.GEMINI_REMOVE_CUSTOM_VOICE, { id }),
    geminiCheckCustomVoices: () => request(IPC_VOICE_REQUESTS.GEMINI_CHECK_CUSTOM_VOICES, {}),
    geminiAudition: (voiceId) => request(IPC_VOICE_REQUESTS.GEMINI_AUDITION, { voiceId }),
    setVoiceLiveVoice: (voice) => request(IPC_VOICE_REQUESTS.SET_LIVE_VOICE, { voice }),
    setVoiceLiveFallbackVoice: (voice) => request(IPC_VOICE_REQUESTS.SET_LIVE_FALLBACK_VOICE, { voice }),
    liveStart: (sessionId, options) => request<void>(IPC_VOICE_REQUESTS.LIVE_START, { sessionId, localOnce: options?.localOnce === true }),
    liveStop: () => request<void>(IPC_VOICE_REQUESTS.LIVE_STOP),
    speak: (sessionId, replyId, index, text, localOnce) =>
      request<void>(IPC_VOICE_REQUESTS.SPEAK, localOnce ? { sessionId, replyId, index, text, localOnce } : { sessionId, replyId, index, text }),
    stopSpeaking: (replyId) => request<void>(IPC_VOICE_REQUESTS.STOP_SPEAKING, ...(replyId === undefined ? [] : [{ replyId }])),
    pickReplyClip: () => request<TtsStatus | null>(IPC_VOICE_REQUESTS.PICK_REPLY_CLIP),
    removeReplyClip: () => request<TtsStatus>(IPC_VOICE_REQUESTS.REMOVE_REPLY_CLIP),
    onState: (handler) => on<VoiceStatus>(IPC_VOICE_EVENTS.STATE, handler),
    onDownloadProgress: (handler) => on<VoiceDownloadProgress>(IPC_VOICE_EVENTS.DOWNLOAD_PROGRESS, handler),
    onTranscript: (handler) => on<VoiceTranscript>(IPC_VOICE_EVENTS.TRANSCRIPT, handler),
    onOutcome: (handler) => on<VoiceOutcome>(IPC_VOICE_EVENTS.OUTCOME, handler),
    onError: (handler) => on<VoiceErrorPayload>(IPC_VOICE_EVENTS.ERROR, handler),
    onSpeakState: (handler) => on<VoiceSpeakState>(IPC_VOICE_EVENTS.SPEAK_STATE, handler),
    onSpeakError: (handler) => on<VoiceSpeakError>(IPC_VOICE_EVENTS.SPEAK_ERROR, handler),
    onGeminiError: (handler) => on(IPC_VOICE_EVENTS.GEMINI_ERROR, handler),
    onLiveState: (handler) => on<VoiceLiveState>(IPC_VOICE_EVENTS.LIVE_STATE, handler),
    onLiveError: (handler) => on<VoiceLiveError>(IPC_VOICE_EVENTS.LIVE_ERROR, handler),
    onLiveNotice: (handler) => on<VoiceLiveNotice>(IPC_VOICE_EVENTS.LIVE_NOTICE, handler),
    onTurnAdded: (handler) => on<VoiceTurnAdded>(IPC_VOICE_EVENTS.TURN_ADDED, handler),
    onDelegateSent: (handler) => on<VoiceDelegateSent>(IPC_VOICE_EVENTS.DELEGATE_SENT, handler)
  }
}
