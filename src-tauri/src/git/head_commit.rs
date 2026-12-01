// HEAD's message and whether the remote already has it (#1061), so the panel can prefill an amend
// and warn that amending a pushed commit needs a force push afterwards.

use std::path::Path;
use std::time::Duration;

use serde::Serialize;

use super::git::{git_raw, GitError, GitErrorCode};
use super::push::has_upstream;

const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// HEAD's message split at its first line. `pushed` is true only when the upstream contains HEAD.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadCommit {
    pub subject: String,
    pub body: String,
    pub pushed: bool,
}

/// `merge-base --is-ancestor` exits 0 when HEAD is already on the upstream; 1 means it is not and
/// any other code is a git error, so neither counts as pushed.
pub fn is_pushed(has_upstream: bool, ancestor_exit_code: i32) -> bool {
    has_upstream && ancestor_exit_code == 0
}

fn split_message(raw: &str) -> (String, String) {
    let message = raw.trim();
    match message.split_once('\n') {
        Some((subject, body)) => (subject.trim().to_string(), body.trim().to_string()),
        None => (message.to_string(), String::new()),
    }
}

/// Reads HEAD for the amend checkbox; `no-commits` when the branch has none.
pub async fn head_commit(worktree: &Path) -> Result<HeadCommit, GitError> {
    let log = git_raw(
        worktree,
        &[
            "-c",
            "core.fsmonitor=false",
            "log",
            "-1",
            "--no-show-signature",
            "--format=%B",
        ],
        Some(PROBE_TIMEOUT),
    )
    .await;
    if log.code != 0 {
        return Err(GitError::new(
            GitErrorCode::NoCommits,
            "This branch has no commit yet.",
        ));
    }
    let (subject, body) = split_message(&log.stdout);
    let upstream = has_upstream(worktree).await;
    let ancestor_exit_code = if upstream {
        git_raw(
            worktree,
            &["merge-base", "--is-ancestor", "HEAD", "@{upstream}"],
            Some(PROBE_TIMEOUT),
        )
        .await
        .code
    } else {
        1
    };
    Ok(HeadCommit {
        subject,
        body,
        pushed: is_pushed(upstream, ancestor_exit_code),
    })
}

#[cfg(test)]
#[path = "head_commit_tests.rs"]
mod tests;
