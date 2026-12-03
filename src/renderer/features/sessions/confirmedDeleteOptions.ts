import type { DeleteConfirmedCounts } from '../../../shared/ipc-worktree-hygiene'

/**
 * The `sessions.delete` options for a confirm that showed `shown`. The counts go with it so the backend
 * refuses a worktree that now holds more; with nothing shown (the check failed) it sends none, and the
 * backend keeps the counts of the last confirm.
 */
export function confirmedDeleteOptions(shown: DeleteConfirmedCounts | null): { confirmed: true; confirmedCounts?: DeleteConfirmedCounts } {
  if (!shown) return { confirmed: true }
  return { confirmed: true, confirmedCounts: { uncommittedFiles: shown.uncommittedFiles, unpushedCommits: shown.unpushedCommits } }
}
