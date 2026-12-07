// Session delete, archive and restore against the per-Session checklist file.

use super::tests::{
    make_repository, make_session, make_state, temp_registry_dir, wait_until_settled,
};
use super::*;
use crate::checklist::store::{LiveSession, StoreError};
use crate::git::test_support::init_repo;

fn live(id: &str) -> LiveSession {
    LiveSession::check(id, |_| true, |_| false).unwrap()
}

/// Writes one checklist change through the manager's store and returns the file it landed in.
async fn seed_checklist(state: &AppState, id: &str) -> std::path::PathBuf {
    let store = state.session_manager.checklists();
    store
        .apply(&live(id), |f| {
            f.next_checklist_seq += 1;
            Ok(())
        })
        .await
        .unwrap();
    store.session_file(id).unwrap()
}

async fn add_archived_session(state: &AppState, id: &str, archived: bool) {
    let mut store = state.registry.lock().await;
    store
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let mut row = make_session(id, "repo-1", "C:/nowhere/worktree", "feature");
    if archived {
        row.archived_at = Some("2026-01-01T00:00:00.000Z".to_string());
    }
    store.add_session(row).await.expect("add_session");
}

#[tokio::test]
async fn delete_removes_checklist_file_and_tombstones_the_session() {
    let dir = temp_registry_dir("checklist-delete");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let session = make_session(
        "checklist-delete",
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
    let file = seed_checklist(&state, "checklist-delete").await;
    assert!(file.exists());

    let args = super::shown_counts::confirmed_delete_args(&state, "checklist-delete").await;
    sessions_delete(state.clone(), args)
        .await
        .expect("delete must succeed");
    wait_until_settled("checklist-delete").await;

    let recreated = state
        .session_manager
        .checklists()
        .apply(&live("checklist-delete"), |_| Ok(()))
        .await;
    assert!(!file.exists());
    assert!(matches!(recreated, Err(StoreError::Tombstoned)));
}

#[tokio::test]
async fn deleting_a_manager_clears_its_cursor_from_the_homes_list_and_keeps_the_list() {
    use crate::checklist::test_support::{checklist, item};
    let dir = temp_registry_dir("checklist-manager-delete");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let mut manager = make_session(
        "tree-manager",
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    manager.parent_session_id = Some("tree-home".to_string());
    manager.manager = true;
    {
        let mut registry = state.registry.lock().await;
        let home = make_session("tree-home", "repo-1", "C:/nowhere/worktree", "feature");
        registry.add_session(home).await.expect("add_session");
        registry.add_session(manager).await.expect("add_session");
    }
    let store = state.session_manager.checklists();
    store
        .apply(&live("tree-home"), |f| {
            let mut list = checklist(vec![item("i1")]);
            list.cursor_mut("tree-home").seen_rev = 1;
            list.cursor_mut("tree-manager").seen_rev = 1;
            f.active = Some(list);
            Ok(())
        })
        .await
        .unwrap();

    let args = super::shown_counts::confirmed_delete_args(&state, "tree-manager").await;
    sessions_delete(state.clone(), args)
        .await
        .expect("delete must succeed");
    wait_until_settled("tree-manager").await;

    let list = store
        .read(&live("tree-home"), |f| f.active.clone())
        .await
        .unwrap()
        .expect("the home's list survives");
    assert!(!list.readers.contains_key("tree-manager"));
    assert_eq!(list.cursor("tree-home").seen_rev, 1);
    assert_eq!(list.items.len(), 1);
}

#[tokio::test]
async fn archive_keeps_checklist_file() {
    let dir = temp_registry_dir("checklist-archive");
    let state = make_state(&dir).await;
    add_archived_session(&state, "checklist-archive", false).await;
    let file = seed_checklist(&state, "checklist-archive").await;

    sessions_archive(
        state.clone(),
        vec![Value::String("checklist-archive".to_string())],
    )
    .await
    .expect("archive must succeed");

    assert!(file.exists());
}

#[tokio::test]
async fn restore_finds_checklist() {
    let dir = temp_registry_dir("checklist-restore");
    let state = make_state(&dir).await;
    add_archived_session(&state, "checklist-restore", true).await;
    seed_checklist(&state, "checklist-restore").await;

    sessions_restore(
        state.clone(),
        vec![Value::String("checklist-restore".to_string())],
    )
    .await
    .expect("restore must succeed");

    let seq = state
        .session_manager
        .checklists()
        .read(&live("checklist-restore"), |f| f.next_checklist_seq)
        .await
        .unwrap();
    assert_eq!(seq, 2);
}
