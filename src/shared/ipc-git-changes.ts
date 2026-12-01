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

/** HEAD's message split at its first line; `pushed` is true only when the branch's upstream contains HEAD. */
export interface HeadCommit {
  subject: string;
  /** Empty when the message is one line. */
  body: string;
  pushed: boolean;
}

export interface PushOptions {
  /** Runs `git push --force-with-lease`; refused without an upstream and on the default branch. Never a bare `--force`. */
  forceWithLease?: boolean;
}

export interface CreatePullRequestInput {
  /** Trimmed by the backend; must not be empty. */
  title: string;
  body: string;
  draft: boolean;
}

export interface CreatePullRequestResult {
  number: number;
  url: string;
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
  /** With `amend` true rewrites HEAD with the message (an empty index is allowed); omitted or false is a plain commit. */
  commit(sessionId: string, message: string, amend?: boolean): Promise<Result<void>>;
  /** Errors: `no-commits` on a branch without a commit. */
  headCommit(sessionId: string): Promise<Result<HeadCommit>>;
  /** Pushes the branch (setting the upstream when it has none). Errors: `push-rejected` when the remote moved on, `timeout`, `branch-missing` on a detached HEAD, `worktree-busy` while a push or pull request runs. */
  push(sessionId: string, options?: PushOptions): Promise<Result<void>>;
  /** Pushes, then opens a pull request to the Base branch, or returns the branch's existing one. Shares the push errors plus the `gh` ones (`gh-not-found`, `no-github-remote`, `rate-limited`, `gh-failed`). */
  createPullRequest(sessionId: string, input: CreatePullRequestInput): Promise<Result<CreatePullRequestResult>>;
  stopWatching(sessionId: string): Promise<Result<void>>;
  ensureWatching(sessionId: string): Promise<Result<void>>;
}
