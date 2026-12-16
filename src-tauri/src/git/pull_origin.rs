// "Pull from origin" for a Project's main checkout (#2717): fast-forward only, and every case it
// cannot do cleanly is a refusal that leaves the checkout untouched. Nothing here prompts.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::Duration;

use super::git::{git_raw, git_raw_env, GitError, GitErrorCode, GitRawResult};
use super::repo_trust::RepoTrust;
use super::sync_default::{fetch_default, is_dirty, merge_default, MergeOutcome};

const READ_TIMEOUT: Duration = Duration::from_secs(10);

/// Why a pull did nothing. Listed in the order the checks run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullRefusal {
    NoOrigin,
    Detached,
    Dirty,
    NoUpstream,
    Diverged,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PullOutcome {
    Pulled { branch: String, commits: u32 },
    UpToDate { branch: String },
    Refused(PullRefusal),
}

type Locks = Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>;

// One pull at a time per Project: a second click waits, then finds nothing left to pull.
static LOCKS: LazyLock<Locks> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn lock_for(repo_key: &str) -> Arc<tokio::sync::Mutex<()>> {
    LOCKS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .entry(repo_key.to_string())
        .or_default()
        .clone()
}

/// A bounded read-only git call; `LC_ALL=C` keeps the stderr texts the classifiers match stable.
async fn git_read(repo: &Path, args: &[&str]) -> GitRawResult {
    git_raw_env(repo, args, &[("LC_ALL", "C")], Some(READ_TIMEOUT)).await
}

/// A read that neither succeeded nor failed the one way its caller turns into a refusal. A
/// deadline or a spawn failure must never read as "nothing there".
fn unexpected(what: &str, result: &GitRawResult) -> GitError {
    if result.timed_out() {
        return GitError::new(GitErrorCode::Timeout, format!("git {what} timed out"));
    }
    let detail = match result.stderr.trim() {
        "" => result.stdout.trim(),
        stderr => stderr,
    };
    failed(format!("git {what} failed: {detail}"))
}

/// `git remote get-url origin`: exit 2 is git's "No such remote".
fn origin_present(result: &GitRawResult) -> Result<bool, GitError> {
    match result.code {
        0 => Ok(true),
        2 => Ok(false),
        _ => Err(unexpected("remote get-url origin", result)),
    }
}

/// `git symbolic-ref --short HEAD`: `None` only for git's "not a symbolic ref" (detached HEAD).
fn checked_out_branch(result: &GitRawResult) -> Result<Option<String>, GitError> {
    if result.code == 0 {
        let name = result.stdout.trim();
        return Ok((!name.is_empty()).then(|| name.to_string()));
    }
    if result.code == 128 && result.stderr.contains("not a symbolic ref") {
        return Ok(None);
    }
    Err(unexpected("symbolic-ref --short HEAD", result))
}

/// The branch name on `origin` that the checked-out branch tracks; `None` when it tracks nothing,
/// tracks a ref git cannot resolve, or tracks another remote.
fn origin_upstream(result: &GitRawResult) -> Result<Option<String>, GitError> {
    if result.code == 0 {
        return Ok(result
            .stdout
            .trim()
            .strip_prefix("origin/")
            .filter(|name| !name.is_empty())
            .map(str::to_string));
    }
    let no_upstream = [
        "no upstream configured",
        "not stored as a remote-tracking branch",
        "ambiguous argument '@{upstream}'",
    ];
    if result.code == 128 && no_upstream.iter().any(|text| result.stderr.contains(text)) {
        return Ok(None);
    }
    Err(unexpected("rev-parse @{upstream}", result))
}

/// `(ahead, behind)` of HEAD against `origin/<upstream>`; `None` when it cannot be counted.
async fn ahead_behind(repo: &Path, upstream: &str) -> Option<(u32, u32)> {
    let range = format!("HEAD...origin/{upstream}");
    let args: [&str; 6] = [
        "-c",
        "core.fsmonitor=false",
        "rev-list",
        "--left-right",
        "--count",
        &range[..],
    ];
    let result = git_raw(repo, &args, Some(READ_TIMEOUT)).await;
    if result.code != 0 {
        return None;
    }
    let mut counts = result.stdout.split_whitespace();
    let ahead = counts.next()?.parse().ok()?;
    let behind = counts.next()?.parse().ok()?;
    Some((ahead, behind))
}

fn failed(message: String) -> GitError {
    GitError::new(GitErrorCode::GitFailed, message)
}

/// Fast-forwards the checked-out branch of `repo` from its `origin` counterpart. `repo_key`
/// (the Project's id) names the Project for single-flight; a failed or timed-out git call is an
/// error, and only git's own "nothing there" answers are a `Refused` outcome.
pub async fn pull_origin(
    repo_key: &str,
    repo: &Path,
    trust: RepoTrust,
) -> Result<PullOutcome, GitError> {
    let lock = lock_for(repo_key);
    let _turn = lock.lock().await;

    let origin = git_read(repo, &["remote", "get-url", "origin"]).await;
    if !origin_present(&origin)? {
        return Ok(PullOutcome::Refused(PullRefusal::NoOrigin));
    }
    let head = git_read(repo, &["symbolic-ref", "--short", "HEAD"]).await;
    let Some(branch) = checked_out_branch(&head)? else {
        return Ok(PullOutcome::Refused(PullRefusal::Detached));
    };
    if is_dirty(repo).await {
        return Ok(PullOutcome::Refused(PullRefusal::Dirty));
    }
    let tracked = git_read(
        repo,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .await;
    let Some(upstream) = origin_upstream(&tracked)? else {
        return Ok(PullOutcome::Refused(PullRefusal::NoUpstream));
    };

    // A distinct key keeps this fetch apart from a Session pull's fetch of the default branch.
    let fetch_key = format!("{repo_key}#pull-origin");
    if !fetch_default(&fetch_key, repo, &upstream, trust).await {
        return Err(failed(format!("Could not fetch origin/{upstream}")));
    }
    let Some((ahead, behind)) = ahead_behind(repo, &upstream).await else {
        return Err(failed(format!(
            "Could not compare {branch} with origin/{upstream}"
        )));
    };
    if behind == 0 {
        return Ok(PullOutcome::UpToDate { branch });
    }
    if ahead > 0 {
        return Ok(PullOutcome::Refused(PullRefusal::Diverged));
    }
    match merge_default(repo, &upstream, true, trust).await? {
        MergeOutcome::UpToDate => Ok(PullOutcome::UpToDate { branch }),
        MergeOutcome::Merged { commits, .. } => Ok(PullOutcome::Pulled { branch, commits }),
        MergeOutcome::Conflict(files) => Err(failed(format!(
            "git merge --ff-only reported conflicts in {}",
            files.join(", ")
        ))),
    }
}

#[cfg(test)]
#[path = "pull_origin_tests.rs"]
mod tests;
