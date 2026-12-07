// Per-Project restricted-folders persistence tests (#2525); a child of `registry_tests` so they share its helpers.
use super::*;

fn folders(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_string()).collect()
}

#[tokio::test]
async fn a_registry_file_from_before_restricted_folders_loads_with_an_empty_list() {
    let dir = fresh_dir();
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let old = r#"{"version":1,"repositories":[{"id":"repo-1","path":"C:/repos/pinion","name":"pinion","defaultBranch":"main","addedAt":"2026-01-01T00:00:00.000Z"}],"sessions":[]}"#;
    tokio::fs::write(dir.join("registry.json"), old)
        .await
        .unwrap();

    let store = RegistryStore::open(&dir).await.unwrap();

    assert!(store
        .get_repository("repo-1")
        .unwrap()
        .restricted_folders
        .is_empty());
}

#[tokio::test]
async fn saved_restricted_folders_survive_a_reopen_and_clearing_drops_the_key() {
    let dir = fresh_dir();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store
        .add_repository(make_repository("repo-1", "C:/repos/pinion"))
        .await
        .unwrap();

    let updated = store
        .update_repository_restricted_folders("repo-1", folders(&["C:\\secrets", "D:\\keys"]))
        .await
        .unwrap();
    assert_eq!(
        updated.restricted_folders,
        folders(&["C:\\secrets", "D:\\keys"])
    );
    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert_eq!(
        reopened
            .get_repository("repo-1")
            .unwrap()
            .restricted_folders,
        folders(&["C:\\secrets", "D:\\keys"])
    );

    store
        .update_repository_restricted_folders("repo-1", Vec::new())
        .await
        .unwrap();
    let raw = tokio::fs::read_to_string(dir.join("registry.json"))
        .await
        .unwrap();
    assert!(!raw.contains("restrictedFolders"));
}

#[tokio::test]
async fn updating_restricted_folders_of_an_unknown_project_is_not_found() {
    let dir = fresh_dir();
    let mut store = RegistryStore::open(&dir).await.unwrap();

    let err = store
        .update_repository_restricted_folders("missing-id", folders(&["C:\\secrets"]))
        .await
        .unwrap_err();

    match err {
        RegistryStoreError::Registry(e) => assert_eq!(e.code, RegistryErrorCode::NotFound),
        RegistryStoreError::Io(e) => panic!("expected a RegistryError, got Io({e})"),
    }
}

#[tokio::test]
async fn restricted_folders_roll_back_in_memory_on_a_failed_write() {
    let dir = fresh_dir();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store
        .add_repository(make_repository("repo-1", "C:/repos/pinion"))
        .await
        .unwrap();
    store
        .update_repository_restricted_folders("repo-1", folders(&["C:\\kept"]))
        .await
        .unwrap();

    let backup = break_next_write(&dir).await;
    let err = store
        .update_repository_restricted_folders("repo-1", folders(&["C:\\lost"]))
        .await
        .unwrap_err();
    assert!(matches!(err, RegistryStoreError::Io(_)));
    assert_eq!(
        store.get_repository("repo-1").unwrap().restricted_folders,
        folders(&["C:\\kept"])
    );

    restore_write(&dir, backup).await;
}
