// Delete-pending marker tests (#657); a child of `registry_tests` so they share its helpers.
use super::*;

async fn marked_store(dir: &Path) -> RegistryStore {
    let mut store = RegistryStore::open(dir).await.unwrap();
    store
        .add_repository(make_repository("repo-1", "C:/repos/pinion"))
        .await
        .unwrap();
    store
        .add_session(make_session("s1", "repo-1"))
        .await
        .unwrap();
    store
}

fn pending() -> DeletePending {
    DeletePending::new("2026-12-03T10:00:00.000Z".to_string(), 3, 1)
}

#[tokio::test]
async fn should_persist_a_marker_with_the_confirmed_counts_across_a_reopen() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;
    store.mark_delete_pending("s1", pending()).await.unwrap();
    drop(store);

    let reopened = RegistryStore::open(&dir).await.unwrap();
    let marker = reopened.get_session("s1").unwrap().delete_pending.clone();
    assert_eq!(marker, Some(pending()));
    assert_eq!(reopened.delete_pending_sessions().len(), 1);
}

#[tokio::test]
async fn should_leave_the_field_out_of_the_file_for_an_unmarked_row() {
    let dir = fresh_dir();
    let store = marked_store(&dir).await;
    drop(store);

    let text = tokio::fs::read_to_string(dir.join("registry.json"))
        .await
        .unwrap();
    assert!(!text.contains("deletePending"));
}

#[tokio::test]
async fn should_write_residue_in_kebab_case_and_read_it_back() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;
    store.mark_delete_pending("s1", pending()).await.unwrap();
    store
        .record_delete_residue(
            "s1",
            vec![DeleteResidue::Conversation, DeleteResidue::NeedsConfirm],
        )
        .await
        .unwrap();
    drop(store);

    let text = tokio::fs::read_to_string(dir.join("registry.json"))
        .await
        .unwrap();
    assert!(text.contains(r#""conversation""#) && text.contains(r#""needs-confirm""#));
    let reopened = RegistryStore::open(&dir).await.unwrap();
    let residue = &reopened
        .get_session("s1")
        .unwrap()
        .delete_pending
        .as_ref()
        .unwrap()
        .residue;
    assert_eq!(
        residue,
        &vec![DeleteResidue::Conversation, DeleteResidue::NeedsConfirm]
    );
}

#[tokio::test]
async fn should_replace_residue_rather_than_append_to_it() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;
    store.mark_delete_pending("s1", pending()).await.unwrap();
    store
        .record_delete_residue("s1", vec![DeleteResidue::Worktree])
        .await
        .unwrap();
    store
        .record_delete_residue("s1", vec![DeleteResidue::Branch])
        .await
        .unwrap();

    let marker = store.get_session("s1").unwrap().delete_pending.clone();
    assert_eq!(marker.unwrap().residue, vec![DeleteResidue::Branch]);
}

#[tokio::test]
async fn should_refuse_residue_for_a_row_that_was_never_marked() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;

    let err = store
        .record_delete_residue("s1", vec![DeleteResidue::Branch])
        .await
        .unwrap_err();

    assert!(matches!(err, RegistryStoreError::Registry(_)));
    assert!(store.get_session("s1").unwrap().delete_pending.is_none());
}

#[tokio::test]
async fn should_clear_a_marker_and_persist_the_clearing() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;
    store.mark_delete_pending("s1", pending()).await.unwrap();
    store.clear_delete_pending("s1").await.unwrap();
    drop(store);

    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert!(reopened.get_session("s1").unwrap().delete_pending.is_none());
}

#[tokio::test]
async fn should_not_show_a_marker_that_was_not_saved() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;

    let backup = break_next_write(&dir).await;
    let err = store
        .mark_delete_pending("s1", pending())
        .await
        .unwrap_err();
    assert!(matches!(err, RegistryStoreError::Io(_)));
    assert!(store.get_session("s1").unwrap().delete_pending.is_none());
    restore_write(&dir, backup).await;
}

#[tokio::test]
async fn should_keep_the_marker_when_clearing_fails_to_write() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;
    store.mark_delete_pending("s1", pending()).await.unwrap();

    let backup = break_next_write(&dir).await;
    let clear_err = store.clear_delete_pending("s1").await.unwrap_err();
    assert!(matches!(clear_err, RegistryStoreError::Io(_)));
    assert_eq!(
        store.get_session("s1").unwrap().delete_pending,
        Some(pending())
    );
    restore_write(&dir, backup).await;
}

/// The disk refusing the write is the reason a row is left, so the Retry must still show.
#[tokio::test]
async fn should_keep_the_residue_in_memory_when_recording_it_fails_to_write() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;
    store.mark_delete_pending("s1", pending()).await.unwrap();

    let backup = break_next_write(&dir).await;
    let err = store
        .record_delete_residue("s1", vec![DeleteResidue::Row])
        .await
        .unwrap_err();

    assert!(matches!(err, RegistryStoreError::Io(_)));
    let row = store.get_session("s1").unwrap().delete_pending.clone();
    assert_eq!(row.unwrap().residue, vec![DeleteResidue::Row]);
    restore_write(&dir, backup).await;
}

#[tokio::test]
async fn should_report_a_missing_session_as_not_found() {
    let dir = fresh_dir();
    let mut store = marked_store(&dir).await;

    let err = store
        .mark_delete_pending("missing", pending())
        .await
        .unwrap_err();

    match err {
        RegistryStoreError::Registry(e) => assert_eq!(e.code, RegistryErrorCode::NotFound),
        RegistryStoreError::Io(e) => panic!("expected a RegistryError, got Io({e})"),
    }
}
