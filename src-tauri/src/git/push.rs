// Push for a Session's branch. Credentials come from the user's own git credential helper;
// `GIT_TERMINAL_PROMPT=0` makes a missing one fail fast instead of waiting on a prompt nobody sees.

use std::path::Path;
use std::time::Duration;

use crate::fs::worktree_access::with_read_guard;

use super::git::{git_raw, GitError, GitErrorCode, GitRawResult};
use super::repo_trust::{git_raw_for, RepoTrust};
use super::sync_default::current_branch;
use super::worktrees::branch_exists;

const PUSH_TIMEOUT: Duration = Duration::from_secs(120);
/// Bounds every quick read-only git probe in the push and amend flows.
pub(super) const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
const PUSH_ENV: &[(&str, &str)] = &[("GIT_TERMINAL_PROMPT", "0")];
/// `branch.<name>.remote` value git uses when the upstream is a local branch.
const LOCAL_REMOTE: &str = ".";
const FIRST_PUSH_REMOTE: &str = "origin";

/// What the caller asked of a push. Force is always with a lease, never a bare `--force`. `trust`
/// decides whether the Project's pre-push hook (Git LFS) runs; it defaults to not running.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PushOptions {
    pub force_with_lease: bool,
    pub trust: RepoTrust,
}

/// The remote and branch the checked-out branch tracks.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Upstream {
    remote: String,
    branch: String,
}

/// The `git push` arguments. The destination is always the local branch name, so a push never
/// lands on a differently named remote branch. `--set-upstream` is added unless the upstream
/// already matches, so a first push repoints it. `--` keeps a remote name that starts with `-`
/// from being read as an option; the lease form is only reachable once the upstream matches.
pub fn push_args(
    upstream_matches: bool,
    force_with_lease: bool,
    remote: &str,
    branch: &str,
) -> Vec<String> {
    let refspec = format!("HEAD:refs/heads/{branch}");
    let mut args = vec!["push".to_string()];
    if force_with_lease {
        args.push("--force-with-lease".to_string());
    } else if !upstream_matches {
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
    let tracked = abbrev.stdout.trim();
    // A local upstream prints as a bare branch name with no remote prefix.
    if remote == LOCAL_REMOTE {
        return Ok(Some(Upstream {
            remote: remote.to_string(),
            branch: tracked.to_string(),
        }));
    }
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

/// Pushes the checked-out branch to the same-named branch on its remote, never a differently named
/// one. Any upstream that is not a real remote branch of that name gets a first push to `origin`
/// that repoints it. Nothing ahead of a matching upstream succeeds without running git, so a force
/// can never overwrite commits it has not got; a force needs a matching upstream and is refused on
/// the default branch.
pub async fn push(session_id: &str, worktree: &Path, options: PushOptions) -> Result<(), GitError> {
    let Some(branch) = with_read_guard(session_id, current_branch(worktree)).await? else {
        return Err(GitError::new(
            GitErrorCode::BranchMissing,
            "HEAD is detached, so there is no branch to push.",
        ));
    };
    let upstream = upstream_target(session_id, worktree, &branch).await?;
    let matching = upstream
        .as_ref()
        .filter(|target| target.remote != LOCAL_REMOTE && target.branch == branch);
    if options.force_with_lease {
        if matching.is_none() {
            return Err(refusal(
                "A force push needs a branch that already tracks a remote branch of the same name.",
            ));
        }
        let default = default_branch_name(session_id, worktree).await?;
        if default.as_deref() == Some(branch.as_str()) {
            return Err(refusal(
                "A force push is not allowed on the default branch.",
            ));
        }
    }
    let remote = match matching {
        Some(target) => {
            match unpushed_count(session_id, worktree).await? {
                Some(0) => return Ok(()),
                Some(_) => {}
                None => return Err(refusal("Could not count the commits waiting to be pushed.")),
            }
            target.remote.as_str()
        }
        None => {
            let origin = probe(
                session_id,
                worktree,
                &["remote", "get-url", FIRST_PUSH_REMOTE],
            )
            .await?;
            if origin.code != 0 {
                return Err(refusal(
                    "This repository has no `origin` remote to push the branch to.",
                ));
            }
            FIRST_PUSH_REMOTE
        }
    };
    let args = push_args(
        matching.is_some(),
        options.force_with_lease,
        remote,
        &branch,
    );
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = with_read_guard(
        session_id,
        git_raw_for(options.trust, worktree, &args, PUSH_ENV, Some(PUSH_TIMEOUT)),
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
