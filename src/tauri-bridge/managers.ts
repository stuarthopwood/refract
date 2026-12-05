import type { Result } from '../shared/ipc'
import { IPC_MANAGER_REQUESTS } from '../shared/ipc-managers'
import type { ManagerSessionsApi, ManagerSettingsApi, TellDirectorResult } from '../shared/ipc-managers'
import type { Settings } from '../shared/model'

type Request = <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>

export function managerSessionsBridge(request: Request): ManagerSessionsApi {
  return {
    tellDirector: (sessionId, text) => request<TellDirectorResult>(IPC_MANAGER_REQUESTS.SESSIONS_TELL_DIRECTOR, sessionId, text)
  }
}

export function managerSettingsBridge(request: Request): ManagerSettingsApi {
  return {
    setUseManagers: (enabled) => request<Settings>(IPC_MANAGER_REQUESTS.SETTINGS_SET_USE_MANAGERS, enabled)
  }
}
