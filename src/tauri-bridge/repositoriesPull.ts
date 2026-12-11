import type { Result } from '../shared/ipc'
import { IPC_REPOSITORIES_PULL_REQUESTS } from '../shared/ipc-repositories-pull'
import type { PullOriginResult, RepositoriesPullApi } from '../shared/ipc-repositories-pull'

export function repositoriesPullBridge(request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>): RepositoriesPullApi {
  return {
    pullOrigin: (repositoryId) => request<PullOriginResult>(IPC_REPOSITORIES_PULL_REQUESTS.REPOSITORIES_PULL_ORIGIN, repositoryId)
  }
}
