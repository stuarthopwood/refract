// Session cleanup plan and summary shapes (#476), split out of `model.ts` for the size cap.

/** Why a Session is left alone by a cleanup run (FR-272); each reason is shown as text beside the row. */
export type CleanupSkipReason = 'personal' | 'deleting' | 'running' | 'needs-you' | 'open-in-pane' | 'has-children' | 'pr-unavailable' | 'uncommitted' | 'unpushed' | 'holder' | 'failed';
export interface CleanupArchiveRow { sessionId: string; title: string; branch: string; prNumber: number; prMergedAt: string; lastActivityAt: string; }
export interface CleanupDeleteRow { sessionId: string; title: string; branch: string; archivedAt: string; }
export interface CleanupSkippedRow { sessionId: string; title: string; action: 'archive' | 'delete'; reason: CleanupSkipReason; }
/** `sessions.cleanupPreview` result: a dry run. `deleteCapped` counts eligible deletions that did not fit in `delete` (at most 10 listed). */
export interface CleanupPlan { generatedAt: string; archive: CleanupArchiveRow[]; delete: CleanupDeleteRow[]; skipped: CleanupSkippedRow[]; deleteCapped: number; }
/** `freedBytes` is `null` when the folder size could not be read, so no space is ever claimed. */
export interface CleanupSummary {
  finishedAt: string; trigger: 'schedule' | 'manual'; archived: number; deleted: number; freedBytes: number | null; readyToDelete: number;
  skipped: CleanupSkippedRow[]; failed: { sessionId: string; title: string; message: string }[];
}
