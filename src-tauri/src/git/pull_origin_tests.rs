// Tests for `pull_origin.rs`, against real temp repos with a bare `origin`.

use std::path::PathBuf;

use super::*;
use crate::git::test_support::{git_stdout, init_repo, init_repo_with_origin, run_git};

struct Rig {
    /// The Project's main checkout, on `main`, tracking `origin/main`.
    work: PathBuf,
    /// Another developer's clone, used to push commits to `origin`.
    other: PathBuf,
}

async fn rig() -> Rig {
    let (work, origin) = init_repo_with_origin().await;
    run_git(&work, &["push", "-q", "-u", "origin", "main"]).await;

    let url = origin.to_string_lossy().into_owned();
    let other = crate::test_scratch::path(format!("refract-pull-other-{}", uuid::Uuid::new_v4()));
    let parent = other.parent().unwrap().to_path_buf();
    let name = other.file_name().unwrap().to_string_lossy().into_owned();
    run_git(&parent, &["clone", "-q", &url, &name]).await;
    run_git(&other, &["config", "user.email", "other@example.com"]).await;
    run_git(&other, &["config", "user.name", "Other"]).await;
    Rig { work, other }
}

async fn commit_file(repo: &Path, relative: &str) {
    tokio::fs::write(repo.join(relative), relative)
        .await
        .unwrap();
    run_git(repo, &["add", relative]).await;
    run_git(repo, &["commit", "-q", "-m", relative]).await;
}

impl Rig {
    async fn publish(&self, relative: &str) {
        commit_file(&self.other, relative).await;
        run_git(&self.other, &["push", "-q", "origin", "main"]).await;
    }

    async fn pull(&self) -> Result<PullOutcome, GitError> {
        let key = format!("pull-origin-test-{}", uuid::Uuid::new_v4());
        pull_origin(&key, &self.work, RepoTrust::Trusted).await
    }

    async fn head(&self) -> String {
        git_stdout(&self.work, &["rev-parse", "HEAD"]).await
    }
}

fn refused(reason: PullRefusal) -> PullOutcome {
    PullOutcome::Refused(reason)
}

#[tokio::test]
async fn fast_forwards_and_counts_the_commits_it_brought() {
    let rig = rig().await;
    rig.publish("a.txt").await;
    rig.publish("b.txt").await;

    let outcome = rig.pull().await.unwrap();

    assert_eq!(
        outcome,
        PullOutcome::Pulled {
            branch: "main".to_string(),
            commits: 2
        }
    );
    assert!(rig.work.join("a.txt").exists() && rig.work.join("b.txt").exists());
    assert!(!is_dirty(&rig.work).await);
}

#[tokio::test]
async fn nothing_new_on_origin_is_up_to_date() {
    let rig = rig().await;
    let before = rig.head().await;

    assert_eq!(
        rig.pull().await.unwrap(),
        PullOutcome::UpToDate {
            branch: "main".to_string()
        }
    );
    assert_eq!(rig.head().await, before);
}

#[tokio::test]
async fn unpushed_local_commits_alone_are_up_to_date() {
    let rig = rig().await;
    commit_file(&rig.work, "mine.txt").await;
    let before = rig.head().await;

    assert_eq!(
        rig.pull().await.unwrap(),
        PullOutcome::UpToDate {
            branch: "main".to_string()
        }
    );
    assert_eq!(rig.head().await, before);
}

#[tokio::test]
async fn a_dirty_checkout_is_refused_and_left_alone() {
    let rig = rig().await;
    rig.publish("a.txt").await;
    tokio::fs::write(rig.work.join("README.md"), "edited\n")
        .await
        .unwrap();
    let before = rig.head().await;

    assert_eq!(rig.pull().await.unwrap(), refused(PullRefusal::Dirty));
    assert_eq!(rig.head().await, before);
    assert!(!rig.work.join("a.txt").exists());
}

#[tokio::test]
async fn a_diverged_branch_is_refused_and_left_alone() {
    let rig = rig().await;
    commit_file(&rig.work, "local.txt").await;
    rig.publish("remote.txt").await;
    let before = rig.head().await;

    assert_eq!(rig.pull().await.unwrap(), refused(PullRefusal::Diverged));
    assert_eq!(rig.head().await, before);
    assert!(!rig.work.join("remote.txt").exists());
}

#[tokio::test]
async fn a_branch_with_no_upstream_is_refused() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;

    assert_eq!(rig.pull().await.unwrap(), refused(PullRefusal::NoUpstream));
}

#[tokio::test]
async fn a_branch_tracking_another_remote_is_refused() {
    let rig = rig().await;
    let origin_url = git_stdout(&rig.work, &["remote", "get-url", "origin"]).await;
    run_git(&rig.work, &["remote", "add", "backup", &origin_url]).await;
    run_git(&rig.work, &["fetch", "-q", "backup"]).await;
    run_git(
        &rig.work,
        &["branch", "-q", "--set-upstream-to=backup/main", "main"],
    )
    .await;

    assert_eq!(rig.pull().await.unwrap(), refused(PullRefusal::NoUpstream));
}

#[tokio::test]
async fn a_detached_head_is_refused() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "--detach"]).await;

    assert_eq!(rig.pull().await.unwrap(), refused(PullRefusal::Detached));
}

#[tokio::test]
async fn a_repository_without_origin_is_refused() {
    let work = init_repo().await;

    let outcome = pull_origin("pull-origin-no-origin", &work, RepoTrust::Trusted)
        .await
        .unwrap();

    assert_eq!(outcome, refused(PullRefusal::NoOrigin));
}

#[tokio::test]
async fn an_unreachable_origin_is_an_error_with_the_checkout_untouched() {
    let rig = rig().await;
    run_git(
        &rig.work,
        &["remote", "set-url", "origin", "does-not-exist-anywhere"],
    )
    .await;
    let before = rig.head().await;

    let err = rig.pull().await.unwrap_err();

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert_eq!(rig.head().await, before);
}

#[tokio::test]
async fn a_branch_named_differently_on_origin_pulls_from_its_counterpart() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "-c", "local-name"]).await;
    run_git(
        &rig.work,
        &["push", "-q", "origin", "local-name:remote-name"],
    )
    .await;
    run_git(
        &rig.work,
        &["branch", "-q", "--set-upstream-to=origin/remote-name"],
    )
    .await;
    run_git(&rig.other, &["fetch", "-q", "origin"]).await;
    run_git(
        &rig.other,
        &["switch", "-q", "-c", "remote-name", "origin/remote-name"],
    )
    .await;
    commit_file(&rig.other, "renamed.txt").await;
    run_git(&rig.other, &["push", "-q", "origin", "remote-name"]).await;

    assert_eq!(
        rig.pull().await.unwrap(),
        PullOutcome::Pulled {
            branch: "local-name".to_string(),
            commits: 1
        }
    );
    assert!(rig.work.join("renamed.txt").exists());
}
