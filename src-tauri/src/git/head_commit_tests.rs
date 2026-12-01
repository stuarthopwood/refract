// Tests for `head_commit.rs`: the pushed decision, then HEAD read from real repos with a local `origin`.

use super::*;
use crate::git::push::{push, PushOptions};
use crate::git::test_support::{init_repo, init_repo_with_origin, run_git};

#[test]
fn head_is_pushed_only_with_an_upstream_that_contains_it() {
    assert!(is_pushed(true, 0));
}

#[test]
fn head_is_not_pushed_when_the_upstream_lacks_it() {
    assert!(!is_pushed(true, 1));
}

#[test]
fn a_git_error_while_comparing_never_counts_as_pushed() {
    assert!(!is_pushed(true, 128));
}

#[test]
fn a_branch_without_an_upstream_is_never_pushed_even_on_exit_zero() {
    assert!(!is_pushed(false, 0));
}

#[test]
fn the_message_splits_at_its_first_line_and_both_halves_are_trimmed() {
    assert_eq!(
        split_message("  Subject line \n\n Body one\n\nBody two\n"),
        (
            "Subject line".to_string(),
            "Body one\n\nBody two".to_string()
        )
    );
}

#[test]
fn a_one_line_message_has_an_empty_body() {
    assert_eq!(
        split_message("Only a subject\n"),
        ("Only a subject".to_string(), String::new())
    );
}

#[test]
fn unicode_survives_the_split() {
    assert_eq!(
        split_message("Añadir café ☕\n\nÜber cuerpo"),
        ("Añadir café ☕".to_string(), "Über cuerpo".to_string())
    );
}

#[tokio::test]
async fn a_repository_without_commits_reports_no_commits() {
    let dir = crate::test_scratch::path(format!("refract-empty-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    run_git(&dir, &["init", "--initial-branch=main", "-q"]).await;

    let err = head_commit(&dir).await.expect_err("no commits");

    assert_eq!(err.code, GitErrorCode::NoCommits);
}

#[tokio::test]
async fn an_unpublished_commit_is_read_with_its_subject_and_body_and_is_not_pushed() {
    let repo = init_repo().await;
    run_git(
        &repo,
        &[
            "commit",
            "--allow-empty",
            "-q",
            "-m",
            "Add the thing",
            "-m",
            "Because it matters.",
        ],
    )
    .await;

    let head = head_commit(&repo).await.expect("head");

    assert_eq!(
        head,
        HeadCommit {
            subject: "Add the thing".to_string(),
            body: "Because it matters.".to_string(),
            pushed: false,
        }
    );
}

#[tokio::test]
async fn a_pushed_commit_is_marked_pushed() {
    let (repo, _origin) = init_repo_with_origin().await;
    push("head-commit-tests", &repo, PushOptions::default())
        .await
        .expect("push");

    assert!(head_commit(&repo).await.expect("head").pushed);
}

#[tokio::test]
async fn a_commit_made_after_the_push_is_not_pushed() {
    let (repo, _origin) = init_repo_with_origin().await;
    push("head-commit-tests", &repo, PushOptions::default())
        .await
        .expect("push");
    run_git(&repo, &["commit", "--allow-empty", "-q", "-m", "next"]).await;

    assert!(!head_commit(&repo).await.expect("head").pushed);
}

#[tokio::test]
async fn an_amended_commit_is_no_longer_pushed() {
    let (repo, _origin) = init_repo_with_origin().await;
    push("head-commit-tests", &repo, PushOptions::default())
        .await
        .expect("push");
    run_git(&repo, &["commit", "--amend", "-q", "-m", "rewritten"]).await;

    let head = head_commit(&repo).await.expect("head");

    assert_eq!(head.subject, "rewritten");
    assert!(!head.pushed);
}
