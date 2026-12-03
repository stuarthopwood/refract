import type { Result } from '../shared/ipc'
import { IPC_WORKTREE_HYGIENE_REQUESTS } from '../shared/ipc-worktree-hygiene'
import type { LeftoverRemoveRequest, LeftoverWorktree, DeleteResidueRow } from '../shared/ipc-worktree-hygiene'

export function worktreeHygieneBridge(request: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>) {
  return {
    deleteResidue: () => request<DeleteResidueRow[]>(IPC_WORKTREE_HYGIENE_REQUESTS.SESSIONS_DELETE_RESIDUE),
    leftoverWorktrees: (refresh: boolean) =>
      request<LeftoverWorktree[]>(IPC_WORKTREE_HYGIENE_REQUESTS.WORKTREES_LEFTOVER_LIST, { refresh }),
    removeLeftoverWorktree: (req: LeftoverRemoveRequest) =>
      request<null>(IPC_WORKTREE_HYGIENE_REQUESTS.WORKTREES_LEFTOVER_REMOVE, req)
  }
}
