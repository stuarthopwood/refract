import { IPC_AVATAR_EVENTS, IPC_AVATAR_REQUESTS } from '../shared/ipc-avatar'
import type { AvatarApi, AvatarManifestView, AvatarStateEvent } from '../shared/ipc-avatar'
import type { Result, Unsubscribe } from '../shared/ipc'

export function avatarBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>,
  on: <T>(channel: string, handler: (payload: T) => void) => Unsubscribe
): AvatarApi {
  return {
    getManifest: () => request<AvatarManifestView>(IPC_AVATAR_REQUESTS.AVATAR_GET_MANIFEST),
    getState: (sessionId) => request<AvatarStateEvent | null>(IPC_AVATAR_REQUESTS.AVATAR_GET_STATE, sessionId),
    userActive: (sessionId, active) => request<null>(IPC_AVATAR_REQUESTS.AVATAR_USER_ACTIVE, sessionId, active),
    onState: (handler) => on<AvatarStateEvent>(IPC_AVATAR_EVENTS.AVATAR_STATE, handler)
  }
}
