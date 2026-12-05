// Tests for `push.rs`: the pure argument and failure mapping, then real pushes to a local bare `origin`.

use super::*;
use crate::git::test_support::{git_stdout, init_repo, init_repo_with_origin, run_git};

async fn commit_empty(repo: &Path, message: &str) {
    run_git(repo, &["commit", "--allow-empty", "-q", "-m", message]).await;
}

const SESSION: &str = "push-tests";

/// A feature branch whose commit is already on `origin` and tracked, so the next change is ahead.
async fn pushed_feature_branch() -> (std::path::PathBuf, std::path::PathBuf) {
    let (repo, origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "feature"]).await;
    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("first push");
    (repo, origin)
}

#[test]
fn a_branch_without_an_upstream_publishes_it_to_origin_by_explicit_refspec() {
    assert_eq!(
        push_args(false, false, "origin", "feature"),
        [
            "push",
            "--set-upstream",
            "--",
            "origin",
            "HEAD:refs/heads/feature"
        ]
    );
}

#[test]
fn a_matching_upstream_pushes_by_explicit_refspec_without_repointing_the_upstream() {
    assert_eq!(
        push_args(true, false, "origin", "tracked"),
        ["push", "--", "origin", "HEAD:refs/heads/tracked"]
    );
}

#[test]
fn a_force_is_always_the_lease_form_never_a_bare_force() {
    for has_upstream in [true, false] {
        let args = push_args(has_upstream, true, "origin", "feature");

        assert_eq!(
            args,
            [
                "push",
                "--force-with-lease",
                "--",
                "origin",
                "HEAD:refs/heads/feature"
            ]
        );
        assert!(!args.iter().any(|arg| arg == "--force"));
    }
}

#[test]
fn a_remote_name_that_looks_like_a_flag_comes_after_the_option_terminator() {
    let args = push_args(true, false, "--receive-pack=evil", "feature");

    let terminator = args.iter().position(|arg| arg == "--").expect("terminator");
    let remote = args
        .iter()
        .position(|arg| arg == "--receive-pack=evil")
        .expect("remote");
    assert!(terminator < remote, "{args:?}");
}

#[test]
fn credentials_in_a_remote_url_are_stripped_from_git_output() {
    let stderr = "fatal: unable to access 'https://user:secret@example.com/o/r.git/': 403";

    let shown = strip_url_credentials(stderr);

    assert!(!shown.contains("secret"), "{shown}");
    assert!(shown.contains("https://example.com/o/r.git/"), "{shown}");
}

#[test]
fn a_non_fast_forward_stderr_is_push_rejected() {
    let stderr = "! [rejected] feature -> feature (non-fast-forward)";

    assert_eq!(
        classify_push_failure(stderr, false),
        GitErrorCode::PushRejected
    );
}

#[test]
fn a_fetch_first_stderr_is_push_rejected() {
    let stderr = "! [rejected] feature -> feature (fetch first)";

    assert_eq!(
        classify_push_failure(stderr, false),
        GitErrorCode::PushRejected
    );
}

#[test]
fn any_other_stderr_is_git_failed() {
    assert_eq!(
        classify_push_failure("fatal: Authentication failed", false),
        GitErrorCode::GitFailed
    );
    assert_eq!(classify_push_failure("", false), GitErrorCode::GitFailed);
}

#[test]
fn a_timeout_wins_over_a_rejection_in_the_same_stderr() {
    assert_eq!(
        classify_push_failure("non-fast-forward", true),
        GitErrorCode::Timeout
    );
}

#[tokio::test]
async fn the_first_push_sets_the_upstream_and_lands_the_commit_on_origin() {
    let (repo, origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "feature"]).await;
    assert!(!has_upstream(&repo).await);

    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("push");

    assert!(has_upstream(&repo).await);
    let head = git_stdout(&repo, &["rev-parse", "HEAD"]).await;
    assert_eq!(git_stdout(&origin, &["rev-parse", "feature"]).await, head);
}

#[tokio::test]
async fn a_later_commit_is_pushed_without_naming_the_remote_again() {
    let (repo, origin) = pushed_feature_branch().await;
    commit_empty(&repo, "second").await;

    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("push");

    let head = git_stdout(&repo, &["rev-parse", "HEAD"]).await;
    assert_eq!(git_stdout(&origin, &["rev-parse", "feature"]).await, head);
}

#[tokio::test]
async fn nothing_ahead_succeeds_without_running_git_push() {
    let (repo, origin) = pushed_feature_branch().await;
    // A push to this URL would fail, so success proves no push was attempted.
    let gone = origin.join("gone");
    run_git(
        &repo,
        &["remote", "set-url", "origin", gone.to_str().unwrap()],
    )
    .await;

    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("nothing ahead");
}

#[tokio::test]
async fn a_force_with_nothing_ahead_never_runs_git_push() {
    let (repo, origin) = pushed_feature_branch().await;
    let gone = origin.join("gone");
    run_git(
        &repo,
        &["remote", "set-url", "origin", gone.to_str().unwrap()],
    )
    .await;

    push(
        SESSION,
        &repo,
        PushOptions {
            force_with_lease: true,
            ..PushOptions::default()
        },
    )
    .await
    .expect("nothing ahead");
}

#[tokio::test]
async fn a_failing_remote_is_git_failed_with_gits_own_words() {
    let (repo, origin) = pushed_feature_branch().await;
    commit_empty(&repo, "second").await;
    let gone = origin.join("gone");
    run_git(
        &repo,
        &["remote", "set-url", "origin", gone.to_str().unwrap()],
    )
    .await;

    let err = push(SESSION, &repo, PushOptions::default())
        .await
        .expect_err("unreachable origin");

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(err.message.starts_with("git push failed: "), "{err}");
}

#[tokio::test]
async fn an_amended_pushed_commit_is_rejected_then_a_forced_push_replaces_it() {
    let (repo, origin) = pushed_feature_branch().await;
    run_git(&repo, &["commit", "--amend", "-q", "-m", "rewritten"]).await;

    let rejected = push(SESSION, &repo, PushOptions::default())
        .await
        .expect_err("diverged from origin");
    assert_eq!(rejected.code, GitErrorCode::PushRejected);

    push(
        SESSION,
        &repo,
        PushOptions {
            force_with_lease: true,
            ..PushOptions::default()
        },
    )
    .await
    .expect("forced push");
    let head = git_stdout(&repo, &["rev-parse", "HEAD"]).await;
    assert_eq!(git_stdout(&origin, &["rev-parse", "feature"]).await, head);
}

#[tokio::test]
async fn a_force_needs_a_branch_that_already_tracks_a_remote_branch() {
    let (repo, origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "feature"]).await;

    let err = push(
        SESSION,
        &repo,
        PushOptions {
            force_with_lease: true,
            ..PushOptions::default()
        },
    )
    .await
    .expect_err("no upstream");

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(err.message.contains("tracks a remote branch"), "{err}");
    let on_origin = git_stdout(&origin, &["branch", "--list"]).await;
    assert_eq!(on_origin, "", "a refused force must not publish the branch");
}

#[tokio::test]
async fn a_force_is_refused_on_the_default_branch_and_origin_is_untouched() {
    let (repo, origin) = init_repo_with_origin().await;
    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("push");
    let published = git_stdout(&origin, &["rev-parse", "main"]).await;
    run_git(&repo, &["commit", "--amend", "-q", "-m", "rewritten"]).await;

    let err = push(
        SESSION,
        &repo,
        PushOptions {
            force_with_lease: true,
            ..PushOptions::default()
        },
    )
    .await
    .expect_err("default branch");

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(err.message.contains("default branch"), "{err}");
    assert_eq!(git_stdout(&origin, &["rev-parse", "main"]).await, published);
}

#[tokio::test]
async fn a_detached_head_has_no_branch_to_push() {
    let repo = init_repo().await;
    run_git(&repo, &["checkout", "-q", "--detach"]).await;

    let err = push(SESSION, &repo, PushOptions::default())
        .await
        .expect_err("detached");

    assert_eq!(err.code, GitErrorCode::BranchMissing);
}

/// Local `x` tracking `origin/main` with one commit ahead. Returns `(repo, origin)`.
async fn x_tracking_origin_main() -> (std::path::PathBuf, std::path::PathBuf) {
    let (repo, origin) = init_repo_with_origin().await;
    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("publish main");
    run_git(&repo, &["remote", "set-head", "origin", "main"]).await;
    run_git(
        &repo,
        &["checkout", "-q", "-b", "x", "--track", "origin/main"],
    )
    .await;
    commit_empty(&repo, "ahead of main").await;
    (repo, origin)
}

#[tokio::test]
async fn a_force_is_refused_when_the_upstream_name_differs_and_nothing_is_published() {
    let (repo, origin) = x_tracking_origin_main().await;
    let published = git_stdout(&origin, &["rev-parse", "main"]).await;

    let err = push(
        SESSION,
        &repo,
        PushOptions {
            force_with_lease: true,
            ..PushOptions::default()
        },
    )
    .await
    .expect_err("upstream name differs");

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(err.message.contains("tracks a remote branch"), "{err}");
    assert_eq!(git_stdout(&origin, &["rev-parse", "main"]).await, published);
    assert_eq!(
        git_stdout(&origin, &["branch", "--list", "x"]).await,
        "",
        "a refused force must not publish the local branch either"
    );
}

#[tokio::test]
async fn a_branch_tracking_main_pushes_to_its_own_name_and_leaves_main_untouched() {
    let (repo, origin) = x_tracking_origin_main().await;
    let main_before = git_stdout(&origin, &["rev-parse", "main"]).await;

    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("push");

    let head = git_stdout(&repo, &["rev-parse", "HEAD"]).await;
    assert_eq!(
        git_stdout(&origin, &["rev-parse", "refs/heads/x"]).await,
        head
    );
    assert_eq!(
        git_stdout(&origin, &["rev-parse", "main"]).await,
        main_before
    );
    assert_eq!(
        git_stdout(&repo, &["rev-parse", "--abbrev-ref", "@{upstream}"]).await,
        "origin/x",
        "the upstream is repointed to the same-named branch"
    );
}

#[tokio::test]
async fn a_branch_tracking_a_differently_named_remote_branch_pushes_to_its_own_name() {
    let (repo, origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "x"]).await;
    run_git(&repo, &["push", "-q", "origin", "x:y"]).await;
    run_git(&repo, &["branch", "-q", "--set-upstream-to=origin/y"]).await;
    let y_before = git_stdout(&origin, &["rev-parse", "refs/heads/y"]).await;
    commit_empty(&repo, "ahead of y").await;

    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("push");

    let head = git_stdout(&repo, &["rev-parse", "HEAD"]).await;
    assert_eq!(
        git_stdout(&origin, &["rev-parse", "refs/heads/x"]).await,
        head
    );
    assert_eq!(
        git_stdout(&origin, &["rev-parse", "refs/heads/y"]).await,
        y_before
    );
    assert_eq!(unpushed_count(SESSION, &repo).await.unwrap(), Some(0));
}

#[tokio::test]
async fn a_branch_tracking_a_local_branch_makes_a_first_push_to_origin() {
    let (repo, origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "x", "--track", "main"]).await;
    commit_empty(&repo, "ahead of main").await;

    push(SESSION, &repo, PushOptions::default())
        .await
        .expect("first push");

    let head = git_stdout(&repo, &["rev-parse", "HEAD"]).await;
    assert_eq!(
        git_stdout(&origin, &["rev-parse", "refs/heads/x"]).await,
        head
    );
    assert_eq!(
        git_stdout(&origin, &["branch", "--list", "main"]).await,
        "",
        "the local upstream must not be published as a side effect"
    );
    assert_eq!(
        git_stdout(&repo, &["rev-parse", "--abbrev-ref", "@{upstream}"]).await,
        "origin/x"
    );
}

#[tokio::test]
async fn a_force_on_a_branch_tracking_a_local_branch_is_refused() {
    let (repo, origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "x", "--track", "main"]).await;
    commit_empty(&repo, "ahead of main").await;

    let err = push(
        SESSION,
        &repo,
        PushOptions {
            force_with_lease: true,
            ..PushOptions::default()
        },
    )
    .await
    .expect_err("local upstream");

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(err.message.contains("tracks a remote branch"), "{err}");
    assert_eq!(git_stdout(&origin, &["branch", "--list"]).await, "");
}

#[tokio::test]
async fn a_first_push_without_an_origin_remote_is_refused() {
    let (repo, _origin) = init_repo_with_origin().await;
    run_git(&repo, &["checkout", "-q", "-b", "feature"]).await;
    run_git(&repo, &["remote", "remove", "origin"]).await;

    let err = push(SESSION, &repo, PushOptions::default())
        .await
        .expect_err("no origin");

    assert_eq!(err.code, GitErrorCode::GitFailed);
    assert!(err.message.contains("no `origin` remote"), "{err}");
}
