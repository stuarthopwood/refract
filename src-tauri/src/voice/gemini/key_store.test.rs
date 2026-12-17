use std::sync::Arc;

use keyring_core::{mock, CredentialStore};

use super::*;

fn key(text: &str) -> ApiKey {
    ApiKey::new(text).unwrap()
}

fn mock_entry() -> Entry {
    let store: Arc<CredentialStore> = mock::Store::new().unwrap();
    Entry::new_in_store(&store, SERVICE, USER).unwrap()
}

#[test]
fn the_memory_store_sets_replaces_and_clears() {
    let store = MemoryKeyStore::default();
    assert!(store.get().unwrap().is_none());
    store.set(&key("one")).unwrap();
    assert_eq!(store.get().unwrap().unwrap().expose(), "one");
    store.set(&key("two")).unwrap();
    assert_eq!(store.get().unwrap().unwrap().expose(), "two");
    store.clear().unwrap();
    store.clear().unwrap();
    assert!(store.get().unwrap().is_none());
}

#[test]
fn the_credential_store_round_trips_through_the_entry() {
    let store = CredentialManagerStore::from_entry(mock_entry());
    assert!(store.get().unwrap().is_none());
    store.set(&key("abc")).unwrap();
    assert_eq!(store.get().unwrap().unwrap().expose(), "abc");
    store.clear().unwrap();
    assert!(store.get().unwrap().is_none());
    store.clear().unwrap();
}

#[test]
fn a_platform_failure_reads_as_unavailable() {
    let entry = mock_entry();
    let cred: &mock::Cred = entry.as_any().downcast_ref().unwrap();
    cred.set_error(keyring_core::Error::NoStorageAccess(
        "locked".to_owned().into(),
    ));
    let store = CredentialManagerStore::from_entry(entry);
    assert_eq!(store.get().unwrap_err(), KeyStoreError);
}
