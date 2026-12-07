import type { Result } from './ipc';

/** Why Pull is disabled: an agent turn is running, or the worktree holds uncommitted changes. */
export type SyncBlockedReason = 'turn-running' | 'dirty';

/** `sessions.syncStatus` result (#1169, FR-318 to FR-320). */
export interface SessionSyncStatus {
  /** `git rev-list --count HEAD..origin/<default>`; `null` when the fetch or the count failed, so the renderer shows nothing. */
  behind: number | null;
  /** The Project's default branch name, without the `origin/` prefix. */
  defaultBranch: string;
  /** The Session's branch is the default branch itself, so Pull fast-forwards. */
  onDefault: boolean;
  blockedReason: SyncBlockedReason | null;
}

/** `sessions.pullDefault` result. Any other failure is an IPC error carrying git's message with the worktree untouched. */
export type PullDefaultResult =
  | { status: 'merged'; mode: 'fast-forward' | 'merge'; commits: number; defaultBranch: string }
  | { status: 'up-to-date'; defaultBranch: string }
  /** `git merge --abort` already ran; `files` lists the conflicting paths. */
  | { status: 'conflict'; files: string[]; defaultBranch: string }
  | { status: 'blocked'; reason: SyncBlockedReason; defaultBranch: string };

/** The `sessions.*` sync methods (#1169). */
export interface SessionSyncApi {
  /** Quiet-fetches `origin/<default>` (one in-flight fetch per repository), then counts how far the branch is behind it. */
  syncStatus(sessionId: string): Promise<Result<SessionSyncStatus>>;
  /** Fetches, then merges `origin/<default>` into the branch under the worktree write guard. */
  pullDefault(sessionId: string): Promise<Result<PullDefaultResult>>;
}
