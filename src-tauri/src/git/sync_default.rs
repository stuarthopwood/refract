// Pull for a Session's branch (#1169): quiet fetch of `origin/<default>`, the behind count, and the
// merge. Nothing here prompts or opens a window; a failed fetch or count reads as "unknown".

use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::Duration;

use tokio::sync::OnceCell;

use super::git::{git_raw, git_raw_env, GitError, GitErrorCode, GitRawResult};
use super::repo_trust::{git_raw_for, RepoTrust};

const FETCH_TIMEOUT: Duration = Duration::from_secs(30);
const COUNT_TIMEOUT: Duration = Duration::from_secs(10);
const MERGE_TIMEOUT: Duration = Duration::from_secs(120);
/// `GCM_INTERACTIVE` stops Git Credential Manager opening a sign-in window on Windows.
const FETCH_ENV: &[(&str, &str)] = &[("GIT_TERMINAL_PROMPT", "0"), ("GCM_INTERACTIVE", "never")];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MergeMode {
    FastForward,
    Merge,
}

#[derive(Debug, PartialEq, Eq)]
pub enum MergeOutcome {
    UpToDate,
    Merged {
        mode: MergeMode,
        commits: u32,
    },
    /// `git merge --abort` already ran, so the worktree is exactly as before.
    Conflict(Vec<String>),
}

type InFlight = Mutex<HashMap<String, Arc<OnceCell<bool>>>>;

// A Split of Sessions shares one repository, so one fetch serves all of them.
static IN_FLIGHT: LazyLock<InFlight> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Runs `run` once per `key` at a time; callers arriving meanwhile await that one result.
async fn single_flight<F: Future<Output = bool>>(key: &str, run: F) -> bool {
    let cell = {
        let mut map = IN_FLIGHT.lock().unwrap_or_else(PoisonError::into_inner);
        map.entry(key.to_string()).or_default().clone()
    };
    let ok = *cell.get_or_init(|| run).await;
    let mut map = IN_FLIGHT.lock().unwrap_or_else(PoisonError::into_inner);
    if map
        .get(key)
        .is_some_and(|current| Arc::ptr_eq(current, &cell))
    {
        map.remove(key);
    }
    ok
}

/// A ref name never starts with `-`; refusing one keeps it from being read as an option.
fn usable(default: &str) -> bool {
    !default.is_empty() && !default.starts_with('-')
}

/// A user's own ssh setup (env or `core.sshCommand`) wins; otherwise ssh must never prompt.
async fn fetch_env(worktree: &Path) -> Vec<(&'static str, &'static str)> {
    let mut env = FETCH_ENV.to_vec();
    let user_set = std::env::var_os("GIT_SSH_COMMAND").is_some()
        || git_raw(
            worktree,
            &["config", "--get", "core.sshCommand"],
            Some(COUNT_TIMEOUT),
        )
        .await
        .code
            == 0;
    if !user_set {
        env.push(("GIT_SSH_COMMAND", "ssh -o BatchMode=yes"));
    }
    env
}

/// Quiet-fetches `origin/<default>`; `true` when the fetch succeeded. `repo_key` names the
/// repository so concurrent callers share one fetch.
pub async fn fetch_default(
    repo_key: &str,
    worktree: &Path,
    default: &str,
    trust: RepoTrust,
) -> bool {
    if !usable(default) {
        return false;
    }
    let refspec = format!("+refs/heads/{default}:refs/remotes/origin/{default}");
    single_flight(repo_key, async move {
        let args = [
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-recurse-submodules",
            "origin",
            refspec.as_str(),
        ];
        let env = fetch_env(worktree).await;
        git_raw_for(trust, worktree, &args, &env, Some(FETCH_TIMEOUT))
            .await
            .code
            == 0
    })
    .await
}

/// `git rev-list --count HEAD..origin/<default>`; `None` when it cannot be counted.
pub async fn behind_default(worktree: &Path, default: &str) -> Option<u32> {
    if !usable(default) {
        return None;
    }
    let range = format!("HEAD..origin/{default}");
    let result = git_raw(
        worktree,
        &["-c", "core.fsmonitor=false", "rev-list", "--count", &range],
        Some(COUNT_TIMEOUT),
    )
    .await;
    if result.code != 0 {
        return None;
    }
    result.stdout.trim().parse().ok()
}

/// True when a tracked file differs from HEAD or the index. Untracked files are left out: git
/// merges around them and refuses by itself if one would be overwritten. An unreadable status
/// counts as dirty, so a merge is never started on a guess.
pub async fn is_dirty(worktree: &Path) -> bool {
    let args = [
        "-c",
        "core.fsmonitor=false",
        "--no-optional-locks",
        "status",
        "--porcelain",
        "--untracked-files=no",
    ];
    let result = git_raw(worktree, &args, Some(COUNT_TIMEOUT)).await;
    result.code != 0 || !result.stdout.trim().is_empty()
}

/// The branch checked out right now; `None` on a detached HEAD. Read live because the stored
/// branch name goes stale when the user switches branches inside the worktree.
pub async fn current_branch(worktree: &Path) -> Option<String> {
    let result = git_raw(
        worktree,
        &["symbolic-ref", "--short", "HEAD"],
        Some(COUNT_TIMEOUT),
    )
    .await;
    let name = result.stdout.trim();
    (result.code == 0 && !name.is_empty()).then(|| name.to_string())
}

fn failure(what: &str, result: &GitRawResult) -> GitError {
    let detail = match result.stderr.trim() {
        "" => result.stdout.trim(),
        stderr => stderr,
    };
    GitError::new(
        GitErrorCode::GitFailed,
        format!("git {what} failed: {detail}"),
    )
}

async fn merge_in_progress(worktree: &Path) -> bool {
    let args = [
        "-c",
        "core.fsmonitor=false",
        "rev-parse",
        "-q",
        "--verify",
        "MERGE_HEAD",
    ];
    git_raw(worktree, &args, Some(COUNT_TIMEOUT)).await.code == 0
}

async fn conflicting_files(worktree: &Path) -> Vec<String> {
    let args = [
        "-c",
        "core.fsmonitor=false",
        "diff",
        "--name-only",
        "--diff-filter=U",
        "-z",
    ];
    let result = git_raw(worktree, &args, Some(COUNT_TIMEOUT)).await;
    result
        .stdout
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect()
}

/// Merges `origin/<default>` into the checked-out branch: `--ff-only` on the default branch
/// itself, otherwise a normal merge. A conflict is aborted and reported, never left half-done.
pub async fn merge_default(
    worktree: &Path,
    default: &str,
    on_default: bool,
    trust: RepoTrust,
) -> Result<MergeOutcome, GitError> {
    let commits = match behind_default(worktree, default).await {
        Some(0) => return Ok(MergeOutcome::UpToDate),
        Some(commits) => commits,
        None => {
            return Err(GitError::new(
                GitErrorCode::GitFailed,
                format!("Could not compare this branch with origin/{default}"),
            ))
        }
    };
    let target = format!("origin/{default}");
    let mode = if on_default {
        MergeMode::FastForward
    } else {
        MergeMode::Merge
    };
    let args: [&str; 5] = match mode {
        MergeMode::FastForward => ["-c", "core.fsmonitor=false", "merge", "--ff-only", &target],
        MergeMode::Merge => ["-c", "core.fsmonitor=false", "merge", "--no-edit", &target],
    };
    let result = git_raw_for(trust, worktree, &args, &[], Some(MERGE_TIMEOUT)).await;
    if result.code == 0 {
        return Ok(MergeOutcome::Merged { mode, commits });
    }
    if !merge_in_progress(worktree).await {
        return Err(failure("merge", &result));
    }
    let files = conflicting_files(worktree).await;
    let abort = git_raw(
        worktree,
        &["-c", "core.fsmonitor=false", "merge", "--abort"],
        Some(COUNT_TIMEOUT),
    )
    .await;
    if abort.code != 0 {
        return Err(failure("merge --abort", &abort));
    }
    if files.is_empty() {
        return Err(failure("merge", &result));
    }
    Ok(MergeOutcome::Conflict(files))
}

#[cfg(test)]
#[path = "sync_default_tests.rs"]
mod tests;
