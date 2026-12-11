// "Pull from origin" for a Project's main checkout (#2717): fast-forward only, and every case it
// cannot do cleanly is a refusal that leaves the checkout untouched. Nothing here prompts.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::Duration;

use super::git::{git_raw, GitError, GitErrorCode};
use super::repo_trust::RepoTrust;
use super::sync_default::{current_branch, fetch_default, is_dirty, merge_default, MergeOutcome};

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

async fn has_origin(repo: &Path) -> bool {
    git_raw(repo, &["remote", "get-url", "origin"], Some(READ_TIMEOUT))
        .await
        .code
        == 0
}

/// The branch name on `origin` that the checked-out branch tracks; `None` when it tracks nothing
/// or tracks another remote.
async fn origin_upstream(repo: &Path) -> Option<String> {
    let args = [
        "rev-parse",
        "--abbrev-ref",
        "--symbolic-full-name",
        "@{upstream}",
    ];
    let result = git_raw(repo, &args, Some(READ_TIMEOUT)).await;
    if result.code != 0 {
        return None;
    }
    result
        .stdout
        .trim()
        .strip_prefix("origin/")
        .filter(|name| !name.is_empty())
        .map(str::to_string)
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
/// (the Project's id) names the Project for single-flight; a failed fetch or merge is an error,
/// every other way of not pulling is a `Refused` outcome.
pub async fn pull_origin(
    repo_key: &str,
    repo: &Path,
    trust: RepoTrust,
) -> Result<PullOutcome, GitError> {
    let lock = lock_for(repo_key);
    let _turn = lock.lock().await;

    if !has_origin(repo).await {
        return Ok(PullOutcome::Refused(PullRefusal::NoOrigin));
    }
    let Some(branch) = current_branch(repo).await else {
        return Ok(PullOutcome::Refused(PullRefusal::Detached));
    };
    if is_dirty(repo).await {
        return Ok(PullOutcome::Refused(PullRefusal::Dirty));
    }
    let Some(upstream) = origin_upstream(repo).await else {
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
