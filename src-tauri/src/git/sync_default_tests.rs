// Tests for `sync_default.rs`, against real temp repos with a bare `origin`.

use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use crate::git::repo_trust::RepoTrust;
use crate::git::test_support::{init_repo, run_git};

struct Rig {
    /// The Session's checkout, on `main`, tracking `origin`.
    work: std::path::PathBuf,
    /// Another developer's clone, used to push commits to `origin`.
    other: std::path::PathBuf,
}

async fn rig() -> Rig {
    let work = init_repo().await;
    let origin = crate::test_scratch::path(format!("refract-origin-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&origin).await.unwrap();
    run_git(&origin, &["init", "--bare", "--initial-branch=main", "-q"]).await;
    let url = origin.to_string_lossy().into_owned();
    run_git(&work, &["remote", "add", "origin", &url]).await;
    run_git(&work, &["push", "-q", "-u", "origin", "main"]).await;

    let other = crate::test_scratch::path(format!("refract-other-{}", uuid::Uuid::new_v4()));
    let parent = other.parent().unwrap().to_path_buf();
    let name = other.file_name().unwrap().to_string_lossy().into_owned();
    run_git(&parent, &["clone", "-q", &url, &name]).await;
    run_git(&other, &["config", "user.email", "other@example.com"]).await;
    run_git(&other, &["config", "user.name", "Other"]).await;
    Rig { work, other }
}

async fn commit_file(repo: &Path, relative: &str, content: &str) {
    tokio::fs::write(repo.join(relative), content)
        .await
        .unwrap();
    run_git(repo, &["add", relative]).await;
    run_git(repo, &["commit", "-q", "-m", relative]).await;
}

async fn push(repo: &Path) {
    run_git(repo, &["push", "-q", "origin", "main"]).await;
}

async fn clean_status(repo: &Path) -> bool {
    let result = git_raw(repo, &["status", "--porcelain"], None).await;
    result.code == 0 && result.stdout.is_empty() && !merge_in_progress(repo).await
}

#[tokio::test]
async fn behind_counts_commits_only_after_a_fetch() {
    let rig = rig().await;
    commit_file(&rig.other, "a.txt", "a\n").await;
    commit_file(&rig.other, "b.txt", "b\n").await;
    push(&rig.other).await;

    assert_eq!(behind_default(&rig.work, "main").await, Some(0));
    assert!(
        fetch_default(
            "behind-count",
            &rig.work,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted
        )
        .await
    );
    assert_eq!(behind_default(&rig.work, "main").await, Some(2));
}

#[tokio::test]
async fn a_failed_fetch_and_an_unknown_branch_give_no_count() {
    let rig = rig().await;
    run_git(
        &rig.work,
        &["remote", "set-url", "origin", "does-not-exist-anywhere"],
    )
    .await;

    assert!(
        !fetch_default(
            "failed-fetch",
            &rig.work,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted
        )
        .await
    );
    assert_eq!(behind_default(&rig.work, "no-such-branch").await, None);
    assert_eq!(behind_default(&rig.work, "-oops").await, None);
}

#[tokio::test]
async fn pull_on_the_default_branch_fast_forwards() {
    let rig = rig().await;
    commit_file(&rig.other, "a.txt", "a\n").await;
    commit_file(&rig.other, "b.txt", "b\n").await;
    push(&rig.other).await;
    assert!(
        fetch_default(
            "fast-forward",
            &rig.work,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted
        )
        .await
    );

    let outcome = merge_default(&rig.work, "main", true, RepoTrust::Trusted)
        .await
        .unwrap();

    assert_eq!(
        outcome,
        MergeOutcome::Merged {
            mode: MergeMode::FastForward,
            commits: 2
        }
    );
    assert!(rig.work.join("b.txt").exists());
    assert!(clean_status(&rig.work).await);
}

#[tokio::test]
async fn pull_on_a_feature_branch_makes_a_merge_commit() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;
    commit_file(&rig.work, "mine.txt", "mine\n").await;
    commit_file(&rig.other, "theirs.txt", "theirs\n").await;
    push(&rig.other).await;
    assert!(
        fetch_default(
            "clean-merge",
            &rig.work,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted
        )
        .await
    );

    let outcome = merge_default(&rig.work, "main", false, RepoTrust::Trusted)
        .await
        .unwrap();

    assert_eq!(
        outcome,
        MergeOutcome::Merged {
            mode: MergeMode::Merge,
            commits: 1
        }
    );
    assert!(rig.work.join("mine.txt").exists() && rig.work.join("theirs.txt").exists());
    let parents = git_raw(
        &rig.work,
        &["rev-list", "--parents", "-n", "1", "HEAD"],
        None,
    )
    .await;
    assert_eq!(
        parents.stdout.split_whitespace().count(),
        3,
        "a merge commit has two parents"
    );
    assert!(clean_status(&rig.work).await);
}

#[tokio::test]
async fn a_conflicting_merge_is_aborted_and_names_the_files() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;
    commit_file(&rig.work, "README.md", "mine\n").await;
    commit_file(&rig.other, "README.md", "theirs\n").await;
    push(&rig.other).await;
    assert!(
        fetch_default(
            "conflict",
            &rig.work,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted
        )
        .await
    );
    let before = git_raw(&rig.work, &["rev-parse", "HEAD"], None)
        .await
        .stdout;

    let outcome = merge_default(&rig.work, "main", false, RepoTrust::Trusted)
        .await
        .unwrap();

    assert_eq!(
        outcome,
        MergeOutcome::Conflict(vec!["README.md".to_string()])
    );
    assert!(
        clean_status(&rig.work).await,
        "the abort leaves a clean worktree"
    );
    assert_eq!(
        git_raw(&rig.work, &["rev-parse", "HEAD"], None)
            .await
            .stdout,
        before
    );
    assert_eq!(
        tokio::fs::read_to_string(rig.work.join("README.md"))
            .await
            .unwrap(),
        "mine\n"
    );
}

#[tokio::test]
async fn a_fast_forward_that_cannot_happen_is_an_error_with_the_worktree_untouched() {
    let rig = rig().await;
    commit_file(&rig.work, "local.txt", "local\n").await;
    commit_file(&rig.other, "remote.txt", "remote\n").await;
    push(&rig.other).await;
    assert!(
        fetch_default(
            "diverged",
            &rig.work,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted
        )
        .await
    );

    let err = merge_default(&rig.work, "main", true, RepoTrust::Trusted)
        .await
        .unwrap_err();

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(!rig.work.join("remote.txt").exists());
    assert!(clean_status(&rig.work).await);
}

#[tokio::test]
async fn nothing_behind_is_up_to_date_and_an_uncountable_branch_is_an_error() {
    let rig = rig().await;

    assert_eq!(
        merge_default(&rig.work, "main", true, RepoTrust::Trusted)
            .await
            .unwrap(),
        MergeOutcome::UpToDate
    );
    let err = merge_default(&rig.work, "no-such-branch", false, RepoTrust::Trusted)
        .await
        .unwrap_err();
    assert_eq!(err.code, GitErrorCode::GitFailed);
}

#[tokio::test]
async fn only_tracked_changes_make_a_worktree_dirty() {
    let rig = rig().await;
    assert!(!is_dirty(&rig.work).await);

    tokio::fs::write(rig.work.join("scratch.txt"), "x")
        .await
        .unwrap();
    assert!(
        !is_dirty(&rig.work).await,
        "an untracked file does not block a merge"
    );

    tokio::fs::write(rig.work.join("README.md"), "edited\n")
        .await
        .unwrap();
    assert!(is_dirty(&rig.work).await);

    let missing = crate::test_scratch::path(format!("refract-missing-{}", uuid::Uuid::new_v4()));
    assert!(
        is_dirty(&missing).await,
        "an unreadable status counts as dirty"
    );
}

#[tokio::test]
async fn concurrent_fetches_of_one_repository_run_once() {
    let runs = AtomicUsize::new(0);
    let slow_fetch = || async {
        runs.fetch_add(1, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(50)).await;
        true
    };

    let (first, second) = tokio::join!(
        single_flight("one-repo", slow_fetch()),
        single_flight("one-repo", slow_fetch())
    );

    assert!(first && second);
    assert_eq!(runs.load(Ordering::SeqCst), 1);
    // The slot is released, so a later fetch runs again.
    assert!(single_flight("one-repo", slow_fetch()).await);
    assert_eq!(runs.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn fetches_of_different_repositories_do_not_share() {
    let runs = AtomicUsize::new(0);
    let fetch = || async {
        runs.fetch_add(1, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(20)).await;
        true
    };

    tokio::join!(
        single_flight("repo-a", fetch()),
        single_flight("repo-b", fetch())
    );

    assert_eq!(runs.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn the_live_branch_is_read_and_a_detached_head_has_none() {
    let rig = rig().await;
    assert_eq!(current_branch(&rig.work).await.as_deref(), Some("main"));

    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;
    assert_eq!(current_branch(&rig.work).await.as_deref(), Some("feature"));

    run_git(&rig.work, &["switch", "-q", "--detach"]).await;
    assert_eq!(current_branch(&rig.work).await, None);
}

#[tokio::test]
async fn ssh_is_forced_non_interactive_unless_the_user_chose_a_command() {
    if std::env::var_os("GIT_SSH_COMMAND").is_some() {
        return;
    }
    let rig = rig().await;
    let ssh = |env: &[(&str, &str)]| env.iter().any(|(key, _)| *key == "GIT_SSH_COMMAND");

    assert!(ssh(&fetch_env(&rig.work).await));

    run_git(&rig.work, &["config", "core.sshCommand", "my-ssh"]).await;
    assert!(!ssh(&fetch_env(&rig.work).await));
}
