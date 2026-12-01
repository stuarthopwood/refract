// Tests for the `gh stack` route of `create_pull_request`: init when the branch is in no stack,
// submit with or without `--open`, then the title and body edit, against a scripted `gh`.

use std::cell::RefCell;
use std::rc::Rc;

use super::tests::{exit, input, listed, pushed_feature_branch, unique_repo, verb, ScriptedGh};
use super::*;
use crate::github::gh_fake;

const STACKED_VIEW: &str = r#"{"branches":[{"name":"feature"}]}"#;
const PULL_REQUEST: u64 = 41;

/// A scripted `gh` for the stack route. `view` is the `stack view` answer and `init_code` the exit
/// of `stack init`; the first `pr list` finds nothing and the one after the submit finds the new
/// pull request, the same order the real flow sees.
fn stack_gh(repo: &RepoRef, view: GhRawResult, init_code: i32) -> ScriptedGh {
    let found = listed(PULL_REQUEST, repo);
    let (view_code, view_stdout) = (view.code, view.stdout);
    let lookups = Rc::new(RefCell::new(0));
    ScriptedGh::new(move |args| match verb(args).as_str() {
        "pr list" => {
            *lookups.borrow_mut() += 1;
            Some(gh_fake::success(if *lookups.borrow() == 1 {
                "[]"
            } else {
                found.as_str()
            }))
        }
        "stack view" => Some(GhRawResult {
            code: view_code,
            ..gh_fake::success(view_stdout.as_str())
        }),
        "stack init" => Some(exit(init_code, "")),
        "stack submit" | "pr edit" => Some(gh_fake::success("")),
        _ => None,
    })
}

fn not_stacked() -> GhRawResult {
    exit(2, "")
}

fn stacked() -> GhRawResult {
    gh_fake::success(STACKED_VIEW)
}

#[tokio::test]
async fn a_branch_in_no_stack_is_initialised_submitted_and_then_gets_its_title_and_body() {
    let repo = unique_repo();
    let worktree = pushed_feature_branch().await;
    let gh = stack_gh(&repo, not_stacked(), 0);

    let created = create_pull_request(&worktree, &repo, &input(true))
        .await
        .expect("stack create");

    assert_eq!(created.number, PULL_REQUEST);
    assert_eq!(
        gh.verbs(),
        [
            "pr list",
            "stack view",
            "stack init",
            "stack submit",
            "pr list",
            "pr edit"
        ]
    );
    assert_eq!(
        gh.calls_to("stack init"),
        [stack_init_argv("main", "feature")]
    );
    assert_eq!(
        gh.calls_to("pr edit"),
        [pr_edit_argv(PULL_REQUEST, "Add x", "Does x")]
    );
    assert!(gh.calls_to("pr create").is_empty());
}

#[tokio::test]
async fn a_ready_stack_submit_asks_for_open_pull_requests() {
    let repo = unique_repo();
    let worktree = pushed_feature_branch().await;
    let gh = stack_gh(&repo, not_stacked(), 0);

    create_pull_request(&worktree, &repo, &input(true))
        .await
        .expect("stack create");

    let submit = gh.calls_to("stack submit");
    assert_eq!(submit, [stack_submit_argv(false)]);
    assert!(submit[0].contains(&"--open".to_string()));
}

#[tokio::test]
async fn a_draft_stack_submit_leaves_out_open() {
    let repo = unique_repo();
    let worktree = pushed_feature_branch().await;
    let gh = stack_gh(&repo, not_stacked(), 0);
    let draft = PrCreateInput {
        draft: true,
        ..input(true)
    };

    create_pull_request(&worktree, &repo, &draft)
        .await
        .expect("draft stack create");

    let submit = gh.calls_to("stack submit");
    assert_eq!(submit, [stack_submit_argv(true)]);
    assert!(!submit[0].contains(&"--open".to_string()));
}

#[tokio::test]
async fn a_branch_already_in_a_stack_skips_init() {
    let repo = unique_repo();
    let worktree = pushed_feature_branch().await;
    let gh = stack_gh(&repo, stacked(), 0);

    let created = create_pull_request(&worktree, &repo, &input(true))
        .await
        .expect("stack create");

    assert_eq!(created.number, PULL_REQUEST);
    assert_eq!(
        gh.verbs(),
        [
            "pr list",
            "stack view",
            "stack submit",
            "pr list",
            "pr edit"
        ]
    );
    assert_eq!(
        gh.calls_to("pr edit"),
        [pr_edit_argv(PULL_REQUEST, "Add x", "Does x")]
    );
}

#[tokio::test]
async fn an_init_that_finds_the_branch_already_stacked_is_tolerated_and_submit_follows() {
    let repo = unique_repo();
    let worktree = pushed_feature_branch().await;
    let gh = stack_gh(&repo, not_stacked(), 5);

    let created = create_pull_request(&worktree, &repo, &input(true))
        .await
        .expect("exit 5 is not a failure");

    assert_eq!(created.number, PULL_REQUEST);
    assert_eq!(
        gh.verbs(),
        [
            "pr list",
            "stack view",
            "stack init",
            "stack submit",
            "pr list",
            "pr edit"
        ]
    );
}

#[tokio::test]
async fn any_other_init_failure_stops_before_submit() {
    let repo = unique_repo();
    let worktree = pushed_feature_branch().await;
    let gh = stack_gh(&repo, not_stacked(), 3);

    let err = create_pull_request(&worktree, &repo, &input(true))
        .await
        .expect_err("init failed");

    assert!(matches!(err, PrCreateError::Gh(_)), "{err:?}");
    assert!(gh.calls_to("stack submit").is_empty());
    assert!(gh.calls_to("pr edit").is_empty());
}
