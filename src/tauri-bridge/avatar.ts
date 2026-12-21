import { IPC_AVATAR_EVENTS, IPC_AVATAR_REQUESTS } from '../shared/ipc-avatar'
import type { AvatarApi, AvatarCharacterSummary, AvatarCharactersView, AvatarManifestView, AvatarSettingsApi, AvatarStateEvent } from '../shared/ipc-avatar'
import type { Result, Unsubscribe } from '../shared/ipc'
import type { Settings } from '../shared/model'

export function avatarBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>,
  on: <T>(channel: string, handler: (payload: T) => void) => Unsubscribe
): AvatarApi {
  return {
    getManifest: () => request<AvatarManifestView>(IPC_AVATAR_REQUESTS.AVATAR_GET_MANIFEST),
    getCharacters: () => request<AvatarCharactersView>(IPC_AVATAR_REQUESTS.AVATAR_GET_CHARACTERS),
    getState: (sessionId) => request<AvatarStateEvent | null>(IPC_AVATAR_REQUESTS.AVATAR_GET_STATE, sessionId),
    getFrame: (characterId, frameKey) => request<{ dataUrl: string }>(IPC_AVATAR_REQUESTS.AVATAR_GET_FRAME, characterId, frameKey),
    showCharactersFolder: () => request<null>(IPC_AVATAR_REQUESTS.AVATAR_SHOW_CHARACTERS_FOLDER),
    importPack: (kind) => request<AvatarCharacterSummary[] | null>(IPC_AVATAR_REQUESTS.AVATAR_IMPORT_PACK, kind),
    userActive: (sessionId, active) => request<null>(IPC_AVATAR_REQUESTS.AVATAR_USER_ACTIVE, sessionId, active),
    onState: (handler) => on<AvatarStateEvent>(IPC_AVATAR_EVENTS.AVATAR_STATE, handler)
  }
}

export function avatarSettingsBridge(request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>): AvatarSettingsApi {
  return {
    setPersonalAgentCharacter: (enabled) => request<Settings>(IPC_AVATAR_REQUESTS.SETTINGS_SET_PERSONAL_AGENT_CHARACTER, enabled),
    setPersonalAgentCharacterId: (id) => request<Settings>(IPC_AVATAR_REQUESTS.SETTINGS_SET_PERSONAL_AGENT_CHARACTER_ID, id),
    setPersonalAgentCharacterPlacement: (placement, enabled) =>
      request<Settings>(IPC_AVATAR_REQUESTS.SETTINGS_SET_PERSONAL_AGENT_CHARACTER_PLACEMENT, placement, enabled),
    setPersonalAgentCharacterSize: (placement, size) =>
      request<Settings>(IPC_AVATAR_REQUESTS.SETTINGS_SET_PERSONAL_AGENT_CHARACTER_SIZE, placement, size)
  }
}
