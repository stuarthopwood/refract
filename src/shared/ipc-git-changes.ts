import type { Result } from './ipc';
import type { GitChangesSnapshot } from './model';

/** A failed run is an error, never a partial message, so the panel leaves the subject and body untouched. */
export interface GenerateCommitMessageResult {
  subject: string;
  /** Empty when the model wrote none. */
  body: string;
  /** The resolved `commit` role selector (falling back to `default`). */
  model: string;
  /** Bytes of diff sent after the cap and the binary and secret skips. */
  bytesSent: number;
  /** Worktree-relative paths withheld because they look like secrets. */
  skipped: string[];
  truncated: boolean;
}

/** The `gitChanges.*` IPC contract. */
export interface GitChangesApi {
  list(sessionId: string): Promise<Result<{ snapshot: GitChangesSnapshot | null }>>;
  stage(sessionId: string, paths: string[]): Promise<Result<void>>;
  unstage(sessionId: string, paths: string[]): Promise<Result<void>>;
  stageAll(sessionId: string, group: 'changes' | 'untracked'): Promise<Result<void>>;
  unstageAll(sessionId: string): Promise<Result<void>>;
  /** Restores or deletes only the named file paths of `group` (never folders; never `conflicts`); the files are not recoverable. */
  discard(sessionId: string, group: 'changes' | 'staged' | 'untracked', paths: string[]): Promise<Result<void>>;
  diff(sessionId: string, path: string, staged: boolean, untracked: boolean): Promise<Result<{ patch: string; reason: string | null }>>;
  /** Runs `omp commit --dry-run` on a temporary index copy; errors are listed in `contracts/ipc.md`. */
  generateCommitMessage(sessionId: string): Promise<Result<GenerateCommitMessageResult>>;
  /** Kills the running generation and its process tree; succeeds when none runs. */
  cancelCommitMessage(sessionId: string): Promise<Result<void>>;
  commit(sessionId: string, message: string): Promise<Result<void>>;
  stopWatching(sessionId: string): Promise<Result<void>>;
  ensureWatching(sessionId: string): Promise<Result<void>>;
}
