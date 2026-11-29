import type { Result } from './ipc';
import type { CleanupPlan, CleanupSummary } from './session-cleanup';

/** Session cleanup requests (#476, FR-274/FR-275; `contracts/ipc.md`). Each fails with `cleanup-running` while a run is in flight. */
export interface SessionCleanupApi {
  /** A dry run: changes nothing except main setting `sessionCleanup.deleteListed` when a delete period is set. */
  cleanupPreview(): Promise<Result<CleanupPlan>>;
  /** The confirmed run: at most 200 ids per list; main re-evaluates every id and never trusts the earlier preview. */
  cleanupRun(input: { archiveIds: string[]; deleteIds: string[] }): Promise<Result<CleanupSummary>>;
  /** The latest run that archived, deleted or failed something; `null` before the first one. */
  cleanupLast(): Promise<Result<CleanupSummary | null>>;
}
