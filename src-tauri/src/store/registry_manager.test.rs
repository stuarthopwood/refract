// The `manager` flag (#2673); a child of `registry_tests` so it shares its helpers.
use super::*;

#[tokio::test]
async fn should_read_a_row_written_before_managers_existed_as_not_a_manager() {
    let dir = fresh_dir();
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let old_row = r#"{"version":2,"repositories":[{"id":"repo-1","path":"C:/repos/pinion","name":"pinion","defaultBranch":"main","addedAt":"2026-01-01T00:00:00.000Z"}],
        "sessions":[{"id":"s1","repositoryId":"repo-1","name":"n","branch":"b","baseBranch":"main","worktreePath":"C:/w/s1","sessionDir":null,"currentConversation":null,"lastMessageCount":null,"createdAt":"2026-01-01T00:00:00.000Z","lastActivityAt":"2026-01-01T00:00:00.000Z","archivedAt":null}]}"#;
    tokio::fs::write(dir.join("registry.json"), old_row)
        .await
        .unwrap();

    let store = RegistryStore::open(&dir).await.unwrap();

    assert!(!store.get_session("s1").unwrap().manager);
}

#[tokio::test]
async fn should_keep_a_manager_row_a_manager_across_a_reopen_and_show_it_in_the_summary() {
    let dir = fresh_dir();
    let mut manager = make_session("m", "repo-1");
    manager.manager = true;
    let mut other = make_session("o", "repo-1");
    other.branch = Some("calm-heron".to_string());
    other.worktree_path = Some("C:/worktrees/calm-heron".to_string());
    let store = store_with(&dir, vec![manager, other]).await;
    drop(store);

    let reopened = RegistryStore::open(&dir).await.unwrap();

    assert!(reopened.get_session("m").unwrap().manager);
    assert!(!reopened.get_session("o").unwrap().manager);
    let json = serde_json::to_value(reopened.get_session("m").unwrap()).unwrap();
    assert_eq!(json["manager"], true);
    let json = serde_json::to_value(reopened.get_session("o").unwrap()).unwrap();
    assert_eq!(json["manager"], false);
}
