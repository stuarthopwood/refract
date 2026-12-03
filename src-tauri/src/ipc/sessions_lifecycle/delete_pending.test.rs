use super::*;
use crate::git::test_support::init_repo;
use crate::git::worktrees::add_worktree_with_generated_name;
use crate::ipc::sessions_lifecycle::tests::{
    make_repository, make_session, make_state, temp_registry_dir,
};

async fn state_with_marked_worktree(
    label: &str,
    confirmed_uncommitted: i64,
) -> (AppState, Session, std::path::PathBuf) {
    let dir = temp_registry_dir(label);
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    let added = add_worktree_with_generated_name(&repo, "main")
        .await
        .expect("create worktree");
    // The counts a developer would have confirmed: whatever a fresh worktree reports (a repo
    // with no remote counts its commits as unpushed).
    let check = delete_check_for_session(&repo, &added.worktree_path, &added.branch)
        .await
        .expect("check");
    let confirmed_unpushed = check.unpushed_commits;
    let session = make_session(
        label,
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    {
        let mut registry = state.registry.lock().await;
        registry
            .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
            .await
            .expect("add_repository");
        registry
            .add_session(session.clone())
            .await
            .expect("add_session");
        registry
            .mark_delete_pending(
                label,
                DeletePending::new(
                    "2026-01-01T00:00:00.000Z".into(),
                    confirmed_uncommitted,
                    confirmed_unpushed,
                ),
            )
            .await
            .expect("mark");
    }
    (state, session, added.worktree_path)
}

#[tokio::test]
async fn should_finish_a_marked_delete_at_start_and_remove_the_row() {
    let (state, session, worktree) = state_with_marked_worktree("resume-finishes", 0).await;

    resume_pending(state.clone()).await;

    let row = state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .cloned();
    assert!(
        tokio::fs::metadata(&worktree).await.is_err(),
        "row after resume: {:?}",
        row.map(|r| r.delete_pending)
    );
    assert!(state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .is_none());
    assert!(!is_marked(&session.id));
}

#[tokio::test]
async fn should_not_resume_when_the_worktree_holds_more_than_was_confirmed() {
    let (state, session, worktree) = state_with_marked_worktree("resume-needs-confirm", 0).await;
    tokio::fs::write(worktree.join("late-file.txt"), "new work")
        .await
        .expect("write file");

    resume_pending(state.clone()).await;

    assert!(tokio::fs::metadata(&worktree).await.is_ok());
    let row = state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .cloned()
        .expect("row stays");
    assert_eq!(
        row.delete_pending.expect("still marked").residue,
        vec![DeleteResidue::NeedsConfirm]
    );
}

#[tokio::test]
async fn should_record_worktree_residue_and_keep_the_row_when_the_folder_cannot_go() {
    let (state, session, _worktree) = state_with_marked_worktree("steps-residue", 0).await;
    // Outside the worktrees root, so the removal refuses and leaves the folder.
    let stranger = temp_registry_dir("steps-residue-outside").join("not-a-worktree");
    tokio::fs::create_dir_all(&stranger).await.expect("mkdir");
    let mut moved = session.clone();
    moved.worktree_path = Some(stranger.to_string_lossy().to_string());
    let repository = state
        .registry
        .lock()
        .await
        .get_repository("repo-1")
        .cloned()
        .expect("repository");

    let result = run_steps(&state, &moved, &repository).await;

    assert!(result.is_err());
    assert!(tokio::fs::metadata(&stranger).await.is_ok());
    let row = state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .cloned()
        .expect("row stays");
    assert_eq!(
        row.delete_pending.expect("still marked").residue,
        vec![DeleteResidue::Worktree]
    );
    let _ = tokio::fs::remove_dir_all(&stranger).await;
}

#[test]
fn should_list_a_marked_id_among_the_deleting_ids() {
    set_marked("mirror-listed", true);
    assert!(delete_in_flight::deleting_ids().contains(&"mirror-listed".to_string()));
    set_marked("mirror-listed", false);
    assert!(!delete_in_flight::is_deleting("mirror-listed"));
}
