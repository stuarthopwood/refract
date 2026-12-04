use super::*;
use crate::git::test_support::init_repo;
use crate::ipc::sessions_lifecycle::delete_pending;
use crate::ipc::sessions_lifecycle::tests::{
    make_repository, make_session, make_state, temp_registry_dir,
};

#[test]
fn should_hand_back_a_recorded_failure_once() {
    failures().insert(
        "failure-once".to_string(),
        IpcError::new("worktree-held", "A program holds it."),
    );

    let first = take_failure("failure-once").expect("the failure is kept until taken");

    assert_eq!(first.code, "worktree-held");
    assert_eq!(first.message, "A program holds it.");
    assert!(take_failure("failure-once").is_none());
}

#[test]
fn should_forget_an_old_failure_when_the_session_is_claimed_again() {
    failures().insert(
        "failure-stale".to_string(),
        IpcError::new("git-failed", "old"),
    );

    let _claim = claim("failure-stale").expect("not in flight");

    assert!(take_failure("failure-stale").is_none());
}

/// Adds a Session with a real worktree and returns the worktree and the unpushed-commit count a
/// developer would have confirmed deleting (a repo with no remote counts its commits as unpushed).
async fn session_in(
    state: &AppState,
    label: &str,
    repo: &std::path::Path,
) -> (std::path::PathBuf, i64) {
    let added = crate::git::worktrees::add_worktree_with_generated_name(
        repo,
        "main",
        crate::git::repo_trust::RepoTrust::Trusted,
    )
    .await
    .expect("create worktree");
    let check = crate::git::worktree_delete_check::delete_check_for_session(
        repo,
        &added.worktree_path,
        &added.branch,
    )
    .await
    .expect("check");
    let session = make_session(
        label,
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    state
        .registry
        .lock()
        .await
        .add_session(session)
        .await
        .expect("add_session");
    (added.worktree_path, check.unpushed_commits)
}

async fn mark(state: &AppState, label: &str, unpushed: i64) {
    state
        .registry
        .lock()
        .await
        .mark_delete_pending(
            label,
            crate::store::registry::DeletePending::new(
                "2026-01-01T00:00:00.000Z".into(),
                0,
                unpushed,
            ),
        )
        .await
        .expect("mark");
}

#[tokio::test]
async fn the_worktrees_root_goes_with_the_last_session_of_a_project_and_not_before() {
    let state = make_state(&temp_registry_dir("last-session-root")).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let (first_dir, first_unpushed) = session_in(&state, "last-root-a", &repo).await;
    let (second_dir, second_unpushed) = session_in(&state, "last-root-b", &repo).await;
    let root = crate::git::worktrees::worktrees_root(&repo);

    mark(&state, "last-root-a", first_unpushed).await;
    delete_pending::resume_pending(state.clone()).await;
    assert!(!first_dir.exists());
    assert!(second_dir.exists());
    assert!(
        root.is_dir(),
        "another Session still has a folder in the root"
    );

    mark(&state, "last-root-b", second_unpushed).await;
    delete_pending::resume_pending(state.clone()).await;

    assert!(!second_dir.exists());
    assert!(!root.exists(), "no Session is left, so the empty root goes");
}
