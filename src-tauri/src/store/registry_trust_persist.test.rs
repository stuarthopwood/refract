// Project trust on disk (FR-604, FR-616): the version-1 migration, the default for a new Project
// and the rollback of a failed trust change. A child of `registry_tests` so it shares its helpers.

use super::*;

const TWO_PROJECTS: &str = r#""repositories":[
{"id":"r1","path":"C:/repos/a","name":"a","defaultBranch":"main","addedAt":"2026-01-01T00:00:00.000Z"},
{"id":"r2","path":"C:/repos/b","name":"b","defaultBranch":"main","addedAt":"2026-01-01T00:00:00.000Z"}
],"sessions":[]"#;

async fn write_registry(dir: &Path, version: u8, rows: &str) {
    tokio::fs::create_dir_all(dir).await.unwrap();
    let text = format!(r#"{{"version":{version},{rows}}}"#);
    tokio::fs::write(dir.join("registry.json"), text)
        .await
        .unwrap();
}

async fn saved_version(dir: &Path) -> u64 {
    let raw = tokio::fs::read_to_string(dir.join("registry.json"))
        .await
        .unwrap();
    serde_json::from_str::<serde_json::Value>(&raw).unwrap()["version"]
        .as_u64()
        .unwrap()
}

#[tokio::test]
async fn a_registry_from_before_project_trust_keeps_every_project_trusted_and_is_saved_as_current()
{
    let dir = fresh_dir();
    write_registry(&dir, 1, TWO_PROJECTS).await;

    let store = RegistryStore::open(&dir).await.unwrap();

    assert!(store.get_repository("r1").unwrap().trusted);
    assert!(store.get_repository("r2").unwrap().trusted);
    assert_eq!(saved_version(&dir).await, u64::from(REGISTRY_VERSION));
    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert!(reopened.get_repository("r1").unwrap().trusted);
}

#[tokio::test]
async fn a_current_registry_is_not_migrated_so_an_untrusted_project_stays_untrusted() {
    let dir = fresh_dir();
    write_registry(&dir, REGISTRY_VERSION, TWO_PROJECTS).await;

    let store = RegistryStore::open(&dir).await.unwrap();

    assert!(!store.get_repository("r1").unwrap().trusted);
    assert!(!store.get_repository("r2").unwrap().trusted);
}

#[tokio::test]
async fn a_new_registry_starts_at_the_current_version_and_a_new_project_untrusted() {
    let dir = fresh_dir();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store
        .add_repository(make_repository("r1", "C:/repos/a"))
        .await
        .unwrap();

    assert!(!store.get_repository("r1").unwrap().trusted);
    assert_eq!(saved_version(&dir).await, u64::from(REGISTRY_VERSION));
}

#[tokio::test]
async fn a_failed_write_rolls_the_trust_decision_back_in_memory() {
    let dir = fresh_dir();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store
        .add_repository(make_repository("r1", "C:/repos/a"))
        .await
        .unwrap();

    let backup = break_next_write(&dir).await;
    let err = store
        .update_repository_trusted("r1", true)
        .await
        .unwrap_err();
    assert!(matches!(err, RegistryStoreError::Io(_)));
    assert!(!store.get_repository("r1").unwrap().trusted);
    restore_write(&dir, backup).await;

    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert!(!reopened.get_repository("r1").unwrap().trusted);
}

#[tokio::test]
async fn a_failed_write_rolls_a_revoked_trust_back_to_the_previous_value() {
    let dir = fresh_dir();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store
        .add_repository(make_repository("r1", "C:/repos/a"))
        .await
        .unwrap();
    store.update_repository_trusted("r1", true).await.unwrap();

    let backup = break_next_write(&dir).await;
    let err = store
        .update_repository_trusted("r1", false)
        .await
        .unwrap_err();
    assert!(matches!(err, RegistryStoreError::Io(_)));
    assert!(store.get_repository("r1").unwrap().trusted);
    restore_write(&dir, backup).await;
}
