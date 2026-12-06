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
  VoiceTranscript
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
    startRecording: (sessionId) => request<void>(IPC_VOICE_REQUESTS.START_RECORDING, { sessionId }),
    stopRecording: () => request<void>(IPC_VOICE_REQUESTS.STOP_RECORDING),
    cancelRecording: () => request<void>(IPC_VOICE_REQUESTS.CANCEL_RECORDING),
    setInputEnabled: (enabled) => request(IPC_VOICE_REQUESTS.SET_INPUT_ENABLED, { enabled }),
    setPushToTalkKey: (chord) => request(IPC_VOICE_REQUESTS.SET_PUSH_TO_TALK_KEY, { chord }),
    setSendOnRelease: (enabled) => request(IPC_VOICE_REQUESTS.SET_SEND_ON_RELEASE, { enabled }),
    setRepliesEnabled: (enabled) => request(IPC_VOICE_REQUESTS.SET_REPLIES_ENABLED, { enabled }),
    speak: (sessionId, replyId, index, text) => request<void>(IPC_VOICE_REQUESTS.SPEAK, { sessionId, replyId, index, text }),
    stopSpeaking: () => request<void>(IPC_VOICE_REQUESTS.STOP_SPEAKING),
    pickReplyClip: () => request<TtsStatus | null>(IPC_VOICE_REQUESTS.PICK_REPLY_CLIP),
    removeReplyClip: () => request<TtsStatus>(IPC_VOICE_REQUESTS.REMOVE_REPLY_CLIP),
    onState: (handler) => on<VoiceStatus>(IPC_VOICE_EVENTS.STATE, handler),
    onDownloadProgress: (handler) => on<VoiceDownloadProgress>(IPC_VOICE_EVENTS.DOWNLOAD_PROGRESS, handler),
    onTranscript: (handler) => on<VoiceTranscript>(IPC_VOICE_EVENTS.TRANSCRIPT, handler),
    onOutcome: (handler) => on<VoiceOutcome>(IPC_VOICE_EVENTS.OUTCOME, handler),
    onError: (handler) => on<VoiceErrorPayload>(IPC_VOICE_EVENTS.ERROR, handler),
    onSpeakState: (handler) => on<VoiceSpeakState>(IPC_VOICE_EVENTS.SPEAK_STATE, handler),
    onSpeakError: (handler) => on<VoiceSpeakError>(IPC_VOICE_EVENTS.SPEAK_ERROR, handler)
  }
}
