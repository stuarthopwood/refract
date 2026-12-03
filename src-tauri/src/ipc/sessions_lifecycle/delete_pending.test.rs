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

async fn stored_row(state: &AppState, id: &str) -> Option<Session> {
    state.registry.lock().await.get_session(id).cloned()
}

async fn repository_of(state: &AppState) -> Repository {
    state
        .registry
        .lock()
        .await
        .get_repository("repo-1")
        .cloned()
        .expect("repository")
}

#[tokio::test]
async fn should_finish_a_resume_when_the_worktree_folder_is_already_gone() {
    let (state, session, worktree) = state_with_marked_worktree("resume-folder-gone", 0).await;
    tokio::fs::remove_dir_all(&worktree).await.expect("remove");

    resume_pending(state.clone()).await;

    assert!(stored_row(&state, &session.id).await.is_none());
    assert!(!is_marked(&session.id));
}

#[tokio::test]
async fn should_leave_a_marked_row_with_no_worktree_path_marked_and_keep_earlier_residue() {
    let state = make_state(&temp_registry_dir("resume-no-path")).await;
    let session = make_session(
        "resume-no-path",
        "repo-1",
        "C:/nowhere/worktree",
        "branch-x",
    );
    {
        let mut registry = state.registry.lock().await;
        registry
            .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
            .await
            .expect("add_repository");
        registry
            .add_session(session.clone())
            .await
            .expect("add_session");
        registry
            .mark_delete_pending(
                &session.id,
                DeletePending::new("2026-01-01T00:00:00.000Z".into(), 0, 0),
            )
            .await
            .expect("mark");
        registry
            .record_delete_residue(&session.id, vec![DeleteResidue::Held])
            .await
            .expect("record");
    }
    // The store refuses such a row, so it is made the way a hand edit would: on disk, then reloaded.
    let file = state.data_dir.join("registry.json");
    let mut json: Value =
        serde_json::from_str(&std::fs::read_to_string(&file).expect("read")).expect("json");
    json["sessions"][0]
        .as_object_mut()
        .expect("row")
        .remove("worktreePath");
    std::fs::write(&file, serde_json::to_string(&json).expect("encode")).expect("write");
    *state.registry.lock().await = crate::store::registry::RegistryStore::open(&state.data_dir)
        .await
        .expect("reopen");

    resume_pending(state.clone()).await;
    resume_pending(state.clone()).await;

    let row = stored_row(&state, &session.id).await.expect("row stays");
    assert_eq!(
        row.delete_pending.expect("still marked").residue,
        vec![DeleteResidue::Held]
    );
}

#[tokio::test]
async fn should_record_conversation_residue_when_the_log_folder_cannot_be_removed() {
    let (state, session, worktree) = state_with_marked_worktree("steps-conversation", 0).await;
    // Outside OMP's Sessions folder, so the log removal refuses and the folder stays.
    let logs = temp_registry_dir("steps-conversation-logs").join("session-logs");
    tokio::fs::create_dir_all(&logs).await.expect("mkdir");
    let mut with_logs = session.clone();
    with_logs.session_dir = Some(logs.to_string_lossy().to_string());
    let repository = repository_of(&state).await;

    let result = run_steps(&state, &with_logs, &repository).await;

    assert!(result.is_err());
    assert!(tokio::fs::metadata(&worktree).await.is_err());
    assert!(tokio::fs::metadata(&logs).await.is_ok());
    let row = stored_row(&state, &session.id).await.expect("row stays");
    assert_eq!(
        row.delete_pending.expect("still marked").residue,
        vec![DeleteResidue::Conversation]
    );
    let _ = tokio::fs::remove_dir_all(&logs).await;
}

#[tokio::test]
async fn should_record_branch_residue_when_the_folder_is_gone_and_the_branch_cannot_go() {
    let (state, session, worktree) = state_with_marked_worktree("steps-branch", 0).await;
    let repository = repository_of(&state).await;
    let repo = std::path::PathBuf::from(&repository.path);
    let branch = session.branch.clone().expect("branch");
    tokio::fs::remove_dir_all(&worktree).await.expect("remove");
    crate::git::test_support::run_git(&repo, &["worktree", "prune"]).await;
    // A branch checked out in the main checkout cannot be deleted.
    crate::git::test_support::run_git(&repo, &["checkout", "-q", &branch]).await;

    let result = run_steps(&state, &session, &repository).await;

    assert!(result.is_err());
    let row = stored_row(&state, &session.id).await.expect("row stays");
    assert_eq!(
        row.delete_pending.expect("still marked").residue,
        vec![DeleteResidue::Branch]
    );
}

#[tokio::test]
async fn should_refuse_a_second_resume_the_same_way_after_work_grew() {
    let (state, session, worktree) = state_with_marked_worktree("resume-twice", 0).await;
    tokio::fs::write(worktree.join("late-file.txt"), "new work")
        .await
        .expect("write file");

    resume_pending(state.clone()).await;
    resume_pending(state.clone()).await;

    let row = stored_row(&state, &session.id).await.expect("row stays");
    assert_eq!(
        row.delete_pending.expect("still marked").residue,
        vec![DeleteResidue::NeedsConfirm]
    );
    assert!(tokio::fs::metadata(worktree.join("late-file.txt"))
        .await
        .is_ok());
}

#[tokio::test]
async fn should_refuse_a_retry_when_work_grew_and_keep_the_stored_counts() {
    let (state, session, worktree) = state_with_marked_worktree("retry-grew", 0).await;
    tokio::fs::write(worktree.join("late-file.txt"), "new work")
        .await
        .expect("write file");
    let repository = repository_of(&state).await;
    let marked_row = stored_row(&state, &session.id).await.expect("row");
    let before = marked_row.delete_pending.clone().expect("marker");

    let err = mark(&state, &marked_row, &repository, None)
        .await
        .expect_err("refused");

    assert_eq!(err.code, CONFIRM_REQUIRED);
    let after = stored_row(&state, &session.id)
        .await
        .and_then(|r| r.delete_pending)
        .expect("marker stays");
    assert_eq!(after.confirmed_uncommitted, before.confirmed_uncommitted);
    assert_eq!(after.confirmed_unpushed, before.confirmed_unpushed);
}

#[tokio::test]
async fn should_raise_the_stored_counts_only_to_counts_the_dialog_showed() {
    let (state, session, worktree) = state_with_marked_worktree("retry-shown", 0).await;
    tokio::fs::write(worktree.join("late-file.txt"), "new work")
        .await
        .expect("write file");
    let repository = repository_of(&state).await;
    let marked_row = stored_row(&state, &session.id).await.expect("row");
    let unpushed = marked_row
        .delete_pending
        .clone()
        .expect("marker")
        .confirmed_unpushed;

    let too_low = ConfirmedCounts {
        uncommitted: 0,
        unpushed,
    };
    let refused = mark(&state, &marked_row, &repository, Some(too_low)).await;
    assert_eq!(refused.expect_err("refused").code, CONFIRM_REQUIRED);

    let shown = ConfirmedCounts {
        uncommitted: 1,
        unpushed,
    };
    mark(&state, &marked_row, &repository, Some(shown))
        .await
        .expect("marked with the shown counts");
    let after = stored_row(&state, &session.id)
        .await
        .and_then(|r| r.delete_pending)
        .expect("marker");
    assert_eq!(after.confirmed_uncommitted, 1);
}

#[tokio::test]
async fn should_treat_an_unreadable_repository_as_needing_confirmation_not_as_zero() {
    let (state, session, worktree) = state_with_marked_worktree("mark-unreadable", 0).await;
    let mut repository = repository_of(&state).await;
    repository.path = temp_registry_dir("mark-unreadable-gone")
        .join("no-such-repo")
        .to_string_lossy()
        .to_string();
    let row = stored_row(&state, &session.id).await.expect("row");

    let err = mark(&state, &row, &repository, None)
        .await
        .expect_err("refused");

    assert_eq!(err.code, CONFIRM_REQUIRED);
    assert!(tokio::fs::metadata(&worktree).await.is_ok());
    assert!(
        exceeds_confirmed(
            &repository,
            &worktree,
            session.branch.as_deref().expect("branch"),
            row.delete_pending.as_ref().expect("marker"),
        )
        .await
    );
}
