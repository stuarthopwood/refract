// Push for a Session's branch. Credentials come from the user's own git credential helper;
// `GIT_TERMINAL_PROMPT=0` makes a missing one fail fast instead of waiting on a prompt nobody sees.

use std::path::Path;
use std::time::Duration;

use crate::fs::worktree_access::with_read_guard;

use super::git::{git_raw, git_raw_env, GitError, GitErrorCode, GitRawResult};
use super::sync_default::current_branch;
use super::worktrees::branch_exists;

const PUSH_TIMEOUT: Duration = Duration::from_secs(120);
/// Bounds every quick read-only git probe in the push and amend flows.
pub(super) const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
const PUSH_ENV: &[(&str, &str)] = &[("GIT_TERMINAL_PROMPT", "0")];

/// What the caller asked of a push. Force is always with a lease, never a bare `--force`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PushOptions {
    pub force_with_lease: bool,
}

/// The remote and branch the checked-out branch tracks.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Upstream {
    remote: String,
    branch: String,
}

/// The `git push` arguments. `destination` is the tracked remote branch when there is an upstream
/// and the local name only for a first push, so a branch tracking a differently named remote branch
/// updates that branch instead of silently creating a second one. `--` keeps a remote name that
/// starts with `-` from being read as an option; the lease form is only reachable once an upstream
/// exists.
pub fn push_args(
    has_upstream: bool,
    force_with_lease: bool,
    remote: &str,
    destination: &str,
) -> Vec<String> {
    let refspec = format!("HEAD:refs/heads/{destination}");
    let mut args = vec!["push".to_string()];
    if force_with_lease {
        args.push("--force-with-lease".to_string());
    } else if !has_upstream {
        args.push("--set-upstream".to_string());
    }
    args.push("--".to_string());
    args.push(remote.to_string());
    args.push(refspec);
    args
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

/// Drops `user:password@` from every `scheme://` URL: git echoes the remote URL it was given, and
/// that text reaches the panel and the log.
pub fn strip_url_credentials(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find("://") {
        let (head, tail) = rest.split_at(pos + 3);
        out.push_str(head);
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, '/' | '\'' | '"'))
            .unwrap_or(tail.len());
        let authority = &tail[..end];
        out.push_str(
            authority
                .rsplit_once('@')
                .map_or(authority, |(_, host)| host),
        );
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

/// True when the checked-out branch tracks a remote branch that still resolves.
pub(super) async fn has_upstream(worktree: &Path) -> bool {
    let args = ["rev-parse", "--verify", "--quiet", "@{upstream}"];
    git_raw(worktree, &args, Some(PROBE_TIMEOUT)).await.code == 0
}

/// One read-only git probe under its own worktree read guard.
async fn probe(session_id: &str, worktree: &Path, args: &[&str]) -> Result<GitRawResult, GitError> {
    with_read_guard(session_id, git_raw(worktree, args, Some(PROBE_TIMEOUT))).await
}

/// The remote and branch `branch` tracks; `None` when it tracks nothing that resolves.
async fn upstream_target(
    session_id: &str,
    worktree: &Path,
    branch: &str,
) -> Result<Option<Upstream>, GitError> {
    let abbrev = probe(
        session_id,
        worktree,
        &["rev-parse", "--abbrev-ref", "@{upstream}"],
    )
    .await?;
    if abbrev.code != 0 {
        return Ok(None);
    }
    let key = format!("branch.{branch}.remote");
    let remote = probe(session_id, worktree, &["config", "--get", &key]).await?;
    let remote = remote.stdout.trim();
    if remote.is_empty() {
        return Ok(None);
    }
    // `.` means the branch tracks a local branch: there is no remote to push to, and falling back
    // to `origin` would publish a branch the user never chose to publish.
    if remote == "." {
        return Err(refusal(
            "This branch tracks a local branch, so there is no remote branch to push to.",
        ));
    }
    let tracked = abbrev.stdout.trim();
    Ok(tracked
        .strip_prefix(remote)
        .and_then(|rest| rest.strip_prefix('/'))
        .map(|name| Upstream {
            remote: remote.to_string(),
            branch: name.to_string(),
        }))
}

/// `origin/HEAD` when the clone recorded it, else a local `main` or `master`. The current branch is
/// never a fallback: that would make every branch in a repository without `origin/HEAD` the default.
async fn default_branch_name(
    session_id: &str,
    worktree: &Path,
) -> Result<Option<String>, GitError> {
    let symbolic = probe(
        session_id,
        worktree,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    )
    .await?;
    let reference = symbolic.stdout.trim();
    if symbolic.code == 0 {
        if let Some((_, name)) = reference.split_once('/') {
            return Ok(Some(name.to_string()));
        }
    }
    for candidate in ["main", "master"] {
        if with_read_guard(session_id, branch_exists(worktree, candidate)).await? {
            return Ok(Some(candidate.to_string()));
        }
    }
    Ok(None)
}

/// Commits on HEAD that the upstream does not have; `None` when git cannot count them.
async fn unpushed_count(session_id: &str, worktree: &Path) -> Result<Option<u32>, GitError> {
    let result = probe(
        session_id,
        worktree,
        &["rev-list", "--count", "@{upstream}..HEAD"],
    )
    .await?;
    if result.code != 0 {
        return Ok(None);
    }
    Ok(result.stdout.trim().parse().ok())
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
    GitError::new(
        code,
        format!("git push failed: {}", strip_url_credentials(detail)),
    )
}

/// Pushes the checked-out branch to its remote (`origin` for a first push). With nothing ahead it
/// succeeds without running git, so a force can never overwrite commits it has not got. A force
/// needs an upstream and is refused when the local or the tracked branch is the default branch.
/// Each git call takes the Session's worktree read guard on its own.
pub async fn push(session_id: &str, worktree: &Path, options: PushOptions) -> Result<(), GitError> {
    let Some(branch) = with_read_guard(session_id, current_branch(worktree)).await? else {
        return Err(GitError::new(
            GitErrorCode::BranchMissing,
            "HEAD is detached, so there is no branch to push.",
        ));
    };
    let upstream = upstream_target(session_id, worktree, &branch).await?;
    if options.force_with_lease {
        let Some(target) = &upstream else {
            return Err(refusal(
                "A force push needs a branch that already tracks a remote branch.",
            ));
        };
        let default = default_branch_name(session_id, worktree).await?;
        if default.as_deref() == Some(branch.as_str())
            || default.as_deref() == Some(target.branch.as_str())
        {
            return Err(refusal(
                "A force push is not allowed on the default branch.",
            ));
        }
    }
    if upstream.is_some() {
        match unpushed_count(session_id, worktree).await? {
            Some(0) => return Ok(()),
            Some(_) => {}
            None => return Err(refusal("Could not count the commits waiting to be pushed.")),
        }
    }
    let (remote, destination) = upstream
        .as_ref()
        .map_or(("origin", branch.as_str()), |target| {
            (target.remote.as_str(), target.branch.as_str())
        });
    let args = push_args(
        upstream.is_some(),
        options.force_with_lease,
        remote,
        destination,
    );
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = with_read_guard(
        session_id,
        git_raw_env(worktree, &args, PUSH_ENV, Some(PUSH_TIMEOUT)),
    )
    .await?;
    if result.code == 0 {
        return Ok(());
    }
    Err(push_failure(&result))
}

#[cfg(test)]
#[path = "push_tests.rs"]
mod tests;
