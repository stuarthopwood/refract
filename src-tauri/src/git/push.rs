// Push for a Session's branch (#1061). Credentials come from the user's own git credential helper;
// `GIT_TERMINAL_PROMPT=0` makes a missing one fail fast instead of waiting on a prompt nobody sees.

use std::path::Path;
use std::time::Duration;

use super::git::{git_raw, git_raw_env, GitError, GitErrorCode, GitRawResult};
use super::sync_default::current_branch;
use super::worktrees::branch_exists;

const PUSH_TIMEOUT: Duration = Duration::from_secs(120);
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
const PUSH_ENV: &[(&str, &str)] = &[("GIT_TERMINAL_PROMPT", "0")];

/// What the caller asked of a push. Force is always with a lease, never a bare `--force`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PushOptions {
    pub force_with_lease: bool,
}

/// The `git push` arguments. The lease form wins: it is only reachable once an upstream exists.
pub fn push_args(has_upstream: bool, force_with_lease: bool) -> Vec<&'static str> {
    if force_with_lease {
        vec!["push", "--force-with-lease"]
    } else if has_upstream {
        vec!["push"]
    } else {
        vec!["push", "--set-upstream", "origin", "HEAD"]
    }
}

/// Maps a failed push to the code the panel acts on: a remote that moved on is offered a force
/// push, a timeout a retry, anything else shows git's own words.
pub fn classify_push_failure(stderr: &str, timed_out: bool) -> GitErrorCode {
    if timed_out {
        return GitErrorCode::Timeout;
    }
    if stderr.contains("non-fast-forward") || stderr.contains("fetch first") {
        return GitErrorCode::PushRejected;
    }
    GitErrorCode::GitFailed
}

/// True when the checked-out branch tracks a remote branch that still resolves.
pub(super) async fn has_upstream(worktree: &Path) -> bool {
    let args = ["rev-parse", "--verify", "--quiet", "@{upstream}"];
    git_raw(worktree, &args, Some(PROBE_TIMEOUT)).await.code == 0
}

/// `origin/HEAD` when the clone recorded it, else a local `main` or `master`. The current branch is
/// never a fallback: that would make every branch in a repository without `origin/HEAD` the default.
async fn default_branch_name(worktree: &Path) -> Option<String> {
    let symbolic = git_raw(
        worktree,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
        Some(PROBE_TIMEOUT),
    )
    .await;
    let reference = symbolic.stdout.trim();
    if symbolic.code == 0 {
        if let Some((_, name)) = reference.split_once('/') {
            return Some(name.to_string());
        }
    }
    for candidate in ["main", "master"] {
        if branch_exists(worktree, candidate).await {
            return Some(candidate.to_string());
        }
    }
    None
}

/// Commits on HEAD that the upstream does not have; `None` when git cannot count them.
async fn unpushed_count(worktree: &Path) -> Option<u32> {
    let result = git_raw(
        worktree,
        &["rev-list", "--count", "@{upstream}..HEAD"],
        Some(PROBE_TIMEOUT),
    )
    .await;
    if result.code != 0 {
        return None;
    }
    result.stdout.trim().parse().ok()
}

fn refusal(message: &str) -> GitError {
    GitError::new(GitErrorCode::GitFailed, message)
}

fn push_failure(result: &GitRawResult) -> GitError {
    let code = classify_push_failure(&result.stderr, result.timed_out());
    if code == GitErrorCode::Timeout {
        return GitError::new(code, "git push timed out after 120 seconds.");
    }
    let detail = match result.stderr.trim() {
        "" => result.stdout.trim(),
        stderr => stderr,
    };
    GitError::new(code, format!("git push failed: {detail}"))
}

/// Pushes the checked-out branch to `origin`. With nothing ahead it succeeds without running git,
/// so a force can never overwrite commits it has not got. A force needs an upstream and is
/// refused on the default branch.
pub async fn push(worktree: &Path, options: PushOptions) -> Result<(), GitError> {
    let Some(branch) = current_branch(worktree).await else {
        return Err(GitError::new(
            GitErrorCode::BranchMissing,
            "HEAD is detached, so there is no branch to push.",
        ));
    };
    let upstream = has_upstream(worktree).await;
    if options.force_with_lease {
        if !upstream {
            return Err(refusal(
                "A force push needs a branch that already tracks a remote branch.",
            ));
        }
        if default_branch_name(worktree).await.as_deref() == Some(branch.as_str()) {
            return Err(refusal(
                "A force push is not allowed on the default branch.",
            ));
        }
    }
    if upstream {
        match unpushed_count(worktree).await {
            Some(0) => return Ok(()),
            Some(_) => {}
            None => return Err(refusal("Could not count the commits waiting to be pushed.")),
        }
    }
    let args = push_args(upstream, options.force_with_lease);
    let result = git_raw_env(worktree, &args, PUSH_ENV, Some(PUSH_TIMEOUT)).await;
    if result.code == 0 {
        return Ok(());
    }
    Err(push_failure(&result))
}

#[cfg(test)]
#[path = "push_tests.rs"]
mod tests;
