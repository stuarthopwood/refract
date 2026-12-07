import type { DeleteConfirmedCounts } from '../../../shared/ipc-worktree-hygiene'

/**
 * The `sessions.delete` options for a confirm that showed `shown`. The counts go with it so the backend
 * refuses a worktree that now holds more.
 */
export function confirmedDeleteOptions(shown: DeleteConfirmedCounts): { confirmed: true; confirmedCounts: DeleteConfirmedCounts } {
  return { confirmed: true, confirmedCounts: { uncommittedFiles: shown.uncommittedFiles, unpushedCommits: shown.unpushedCommits } }
}

/**
 * Whether Delete must stay inert: it never sends a confirm without counts the developer saw, so it waits
 * while the check is loading or refreshing, and after one failed (no counts to send).
 */
export function deleteConfirmDisabled(shown: DeleteConfirmedCounts | null, loading: boolean, refreshing: boolean): boolean {
  return loading || refreshing || shown === null
}
