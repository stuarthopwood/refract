import type { Result } from '../shared/ipc'
import { IPC_PREINSTALLED_REQUESTS } from '../shared/ipc-preinstalled'
import type { PreinstalledApi, PreinstalledCommand, PreinstalledItem } from '../shared/ipc-preinstalled'

export function preinstalledBridge(
  request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>
): PreinstalledApi {
  const call = (channel: string, ...args: unknown[]) => request<PreinstalledCommand[]>(channel, ...args)
  const itemsRequest = request<PreinstalledItem[]>
  return {
    commands: {
      list: () => call(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_COMMANDS_LIST),
      save: (input) => call(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_COMMANDS_SAVE, input),
      setEnabled: (name, enabled) => call(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_COMMANDS_SET_ENABLED, name, enabled),
      reset: (name) => call(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_COMMANDS_RESET, name),
      remove: (name) => call(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_COMMANDS_REMOVE, name)
    },
    items: {
      list: () => itemsRequest(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_ITEMS_LIST),
      setEnabled: (kind, name, enabled) =>
        itemsRequest(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_ITEMS_SET_ENABLED, kind, name, enabled),
      reset: (kind, name) => itemsRequest(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_ITEMS_RESET, kind, name),
      open: (kind, origin, name) =>
        request<void>(IPC_PREINSTALLED_REQUESTS.PREINSTALLED_ITEMS_OPEN, kind, origin, name)
    }
  }
}
