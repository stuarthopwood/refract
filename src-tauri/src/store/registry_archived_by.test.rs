// archivedBy persistence tests (#476); a child of `registry_tests` so they share its helpers.
use super::*;

fn cleanup_archive_patch() -> SessionPatch {
    SessionPatch {
        archived_at: Some(Some("2026-01-02T00:00:00.000Z".to_string())),
        archived_by: Some(Some(ARCHIVED_BY_CLEANUP.to_string())),
        ..Default::default()
    }
}

const ONE_SESSION_FILE_HEAD: &str = r#"{"version":1,"repositories":[{"id":"repo-1","path":"C:/repos/pinion","name":"pinion","defaultBranch":"main","addedAt":"2026-01-01T00:00:00.000Z"}],
        "sessions":[{"id":"s1","repositoryId":"repo-1","name":"n","branch":"b","baseBranch":"main","worktreePath":"C:/w/s1","sessionDir":null,"currentConversation":null,"lastMessageCount":null,"createdAt":"2026-01-01T00:00:00.000Z","lastActivityAt":"2026-01-01T00:00:00.000Z","archivedAt":"2026-01-02T00:00:00.000Z""#;

async fn open_with_archived_by(extra: &str) -> RegistryStore {
    let dir = fresh_dir();
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let file = format!("{ONE_SESSION_FILE_HEAD}{extra}}}]}}");
    tokio::fs::write(dir.join("registry.json"), file)
        .await
        .unwrap();
    RegistryStore::open(&dir).await.unwrap()
}

#[tokio::test]
async fn should_round_trip_archived_by_and_leave_it_out_of_the_file_when_absent() {
    let dir = fresh_dir();
    let mut other = make_session("b", "repo-1");
    other.branch = Some("calm-heron".to_string());
    other.worktree_path = Some("C:/worktrees/calm-heron".to_string());
    let mut store = store_with(&dir, vec![make_session("a", "repo-1"), other]).await;
    store
        .update_session("a", cleanup_archive_patch())
        .await
        .unwrap();
    drop(store);

    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened.get_session("a").unwrap().archived_by.as_deref(),
        Some(ARCHIVED_BY_CLEANUP)
    );
    assert_eq!(reopened.get_session("b").unwrap().archived_by, None);
    let text = tokio::fs::read_to_string(dir.join("registry.json"))
        .await
        .unwrap();
    assert_eq!(text.matches("archivedBy").count(), 1);
}

#[tokio::test]
async fn should_read_a_session_archived_before_archived_by_existed_as_hand_archived() {
    let store = open_with_archived_by("").await;
    let session = store.get_session("s1").unwrap();
    assert!(session.archived_at.is_some());
    assert_eq!(session.archived_by, None);
}

#[tokio::test]
async fn should_read_an_unknown_null_or_non_string_archived_by_as_absent() {
    for stored in [
        r#","archivedBy":"someone-else""#,
        r#","archivedBy":null"#,
        r#","archivedBy":7"#,
        r#","archivedBy":{"by":"cleanup"}"#,
        r#","archivedBy":["cleanup"]"#,
    ] {
        let store = open_with_archived_by(stored).await;
        assert_eq!(
            store.get_session("s1").unwrap().archived_by,
            None,
            "{stored}"
        );
    }
    let store = open_with_archived_by(r#","archivedBy":"cleanup""#).await;
    assert_eq!(
        store.get_session("s1").unwrap().archived_by.as_deref(),
        Some(ARCHIVED_BY_CLEANUP)
    );
}

#[tokio::test]
async fn should_clear_archived_by_in_the_same_update_that_clears_archived_at() {
    let dir = fresh_dir();
    let mut store = store_with(&dir, vec![make_session("a", "repo-1")]).await;
    store
        .update_session("a", cleanup_archive_patch())
        .await
        .unwrap();

    let restore = SessionPatch {
        archived_at: Some(None),
        archived_by: Some(None),
        ..Default::default()
    };
    let restored = store.update_session("a", restore).await.unwrap();
    assert_eq!(restored.archived_at, None);
    assert_eq!(restored.archived_by, None);
}

#[tokio::test]
async fn should_put_archived_by_in_the_session_summary_json_only_for_a_cleanup_archive() {
    let mut cleanup = make_session("a", "repo-1");
    cleanup.archived_by = Some(ARCHIVED_BY_CLEANUP.to_string());
    let hand = make_session("b", "repo-1");

    let cleanup_json = serde_json::to_value(&cleanup).unwrap();
    let hand_json = serde_json::to_value(&hand).unwrap();
    assert_eq!(cleanup_json["archivedBy"], "cleanup");
    assert!(hand_json.get("archivedBy").is_none());
}
