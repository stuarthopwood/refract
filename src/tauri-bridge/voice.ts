import type { Result, Unsubscribe } from '../shared/ipc'
import { IPC_VOICE_EVENTS, IPC_VOICE_REQUESTS } from '../shared/ipc-voice'
import type {
  VoiceApi,
  VoiceDownloadProgress,
  VoiceErrorPayload,
  VoiceOutcome,
  VoiceStatus,
  VoiceTranscript
} from '../shared/ipc-voice'

export function voiceBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>,
  on: <T>(channel: string, handler: (payload: T) => void) => Unsubscribe
): VoiceApi {
  return {
    getStatus: () => request<VoiceStatus>(IPC_VOICE_REQUESTS.GET_STATUS),
    download: () => request<VoiceStatus>(IPC_VOICE_REQUESTS.DOWNLOAD),
    cancelDownload: () => request<void>(IPC_VOICE_REQUESTS.CANCEL_DOWNLOAD),
    removeModel: () => request<VoiceStatus>(IPC_VOICE_REQUESTS.REMOVE_MODEL),
    startRecording: (sessionId) => request<void>(IPC_VOICE_REQUESTS.START_RECORDING, { sessionId }),
    stopRecording: () => request<void>(IPC_VOICE_REQUESTS.STOP_RECORDING),
    cancelRecording: () => request<void>(IPC_VOICE_REQUESTS.CANCEL_RECORDING),
    setInputEnabled: (enabled) => request(IPC_VOICE_REQUESTS.SET_INPUT_ENABLED, { enabled }),
    setPushToTalkKey: (chord) => request(IPC_VOICE_REQUESTS.SET_PUSH_TO_TALK_KEY, { chord }),
    setSendOnRelease: (enabled) => request(IPC_VOICE_REQUESTS.SET_SEND_ON_RELEASE, { enabled }),
    onState: (handler) => on<VoiceStatus>(IPC_VOICE_EVENTS.STATE, handler),
    onDownloadProgress: (handler) => on<VoiceDownloadProgress>(IPC_VOICE_EVENTS.DOWNLOAD_PROGRESS, handler),
    onTranscript: (handler) => on<VoiceTranscript>(IPC_VOICE_EVENTS.TRANSCRIPT, handler),
    onOutcome: (handler) => on<VoiceOutcome>(IPC_VOICE_EVENTS.OUTCOME, handler),
    onError: (handler) => on<VoiceErrorPayload>(IPC_VOICE_EVENTS.ERROR, handler)
  }
}
