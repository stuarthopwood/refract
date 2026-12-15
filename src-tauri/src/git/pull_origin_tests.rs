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

#[tokio::test]
async fn a_branch_whose_upstream_ref_is_gone_is_refused_as_no_upstream() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;
    run_git(&rig.work, &["config", "branch.feature.remote", "origin"]).await;
    run_git(
        &rig.work,
        &["config", "branch.feature.merge", "refs/heads/gone"],
    )
    .await;

    assert_eq!(rig.pull().await.unwrap(), refused(PullRefusal::NoUpstream));
}

fn fake(code: i32, stdout: &str, stderr: &str) -> GitRawResult {
    GitRawResult {
        stdout: stdout.to_string(),
        stderr: stderr.to_string(),
        code,
    }
}

fn assert_timeout(err: GitError) {
    assert_eq!(err.code, GitErrorCode::Timeout);
    assert!(err.message.contains("timed out"), "{}", err.message);
}

#[test]
fn a_timed_out_read_is_a_timeout_error_never_a_refusal() {
    let deadline = GitRawResult::deadline;

    assert_timeout(origin_present(&deadline()).unwrap_err());
    assert_timeout(checked_out_branch(&deadline()).unwrap_err());
    assert_timeout(origin_upstream(&deadline()).unwrap_err());
}

#[test]
fn a_failed_spawn_is_a_git_failed_error_naming_the_cause() {
    // `git_raw*` report a spawn failure (git missing from PATH) as exit 1 with the OS message.
    let spawn_failure = fake(1, "", "program not found");

    for err in [
        origin_present(&spawn_failure).unwrap_err(),
        checked_out_branch(&spawn_failure).unwrap_err(),
        origin_upstream(&spawn_failure).unwrap_err(),
    ] {
        assert_eq!(err.code, GitErrorCode::GitFailed);
        assert!(err.message.contains("program not found"), "{}", err.message);
    }
}

#[test]
fn only_gits_no_such_remote_exit_means_no_origin() {
    assert!(origin_present(&fake(0, "../o.git\n", "")).unwrap());
    assert!(!origin_present(&fake(2, "", "error: No such remote 'origin'")).unwrap());

    let not_a_repo = fake(128, "", "fatal: not a git repository");
    assert_eq!(
        origin_present(&not_a_repo).unwrap_err().code,
        GitErrorCode::GitFailed
    );
}

#[test]
fn only_the_no_upstream_outputs_mean_no_upstream() {
    let none_configured = fake(
        128,
        "",
        "fatal: no upstream configured for branch 'feature'",
    );
    let not_tracking_ref = fake(
        128,
        "",
        "fatal: upstream branch 'refs/odd/x' not stored as a remote-tracking branch",
    );
    let ref_gone = fake(
        128,
        "",
        "fatal: ambiguous argument '@{upstream}': unknown revision",
    );
    for result in [none_configured, not_tracking_ref, ref_gone] {
        assert_eq!(origin_upstream(&result).unwrap(), None);
    }

    assert_eq!(
        origin_upstream(&fake(0, "origin/main\n", ""))
            .unwrap()
            .as_deref(),
        Some("main")
    );
    assert_eq!(
        origin_upstream(&fake(0, "backup/main\n", "")).unwrap(),
        None
    );

    let corrupt = fake(128, "", "fatal: bad object HEAD");
    assert_eq!(
        origin_upstream(&corrupt).unwrap_err().code,
        GitErrorCode::GitFailed
    );
}

#[test]
fn only_a_not_a_symbolic_ref_exit_means_a_detached_head() {
    assert_eq!(
        checked_out_branch(&fake(0, "main\n", ""))
            .unwrap()
            .as_deref(),
        Some("main")
    );
    assert_eq!(
        checked_out_branch(&fake(128, "", "fatal: ref HEAD is not a symbolic ref")).unwrap(),
        None
    );
    assert_eq!(
        checked_out_branch(&fake(128, "", "fatal: not a git repository"))
            .unwrap_err()
            .code,
        GitErrorCode::GitFailed
    );
}
