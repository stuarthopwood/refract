// Where the Gemini API key lives: Windows Credential Manager in production, memory in tests.
use std::collections::HashMap;
use std::sync::Mutex;

use keyring_core::Entry;
use zeroize::Zeroizing;

use super::ApiKey;

const SERVICE: &str = "refract";
const USER: &str = "gemini-api-key";

/// The Credential Manager (or its mock) failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyStoreError;

/// Blocking key storage; callers on the async runtime use `spawn_blocking`.
pub trait KeyStore: Send + Sync {
    fn get(&self) -> Result<Option<ApiKey>, KeyStoreError>;
    fn set(&self, key: &ApiKey) -> Result<(), KeyStoreError>;
    /// Removing an absent key succeeds.
    fn clear(&self) -> Result<(), KeyStoreError>;
}

/// The key in the process default `keyring_core` store.
pub struct CredentialManagerStore {
    entry: Entry,
}

impl CredentialManagerStore {
    /// Needs a default `keyring_core` store to have been set at start-up. `Local` persistence keeps
    /// the key on this machine rather than roaming with the Windows profile.
    pub fn new() -> Result<Self, KeyStoreError> {
        let modifiers = HashMap::from([("persistence", "Local")]);
        Entry::new_with_modifiers(SERVICE, USER, &modifiers)
            .map(|entry| Self { entry })
            .map_err(|_| KeyStoreError)
    }

    /// Wraps an entry made in another store, for the mock-store tests.
    pub fn from_entry(entry: Entry) -> Self {
        Self { entry }
    }
}

impl KeyStore for CredentialManagerStore {
    fn get(&self) -> Result<Option<ApiKey>, KeyStoreError> {
        match self.entry.get_password() {
            Ok(secret) => Ok(ApiKey::new(&Zeroizing::new(secret)).ok()),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err(KeyStoreError),
        }
    }

    fn set(&self, key: &ApiKey) -> Result<(), KeyStoreError> {
        self.entry
            .set_password(key.expose())
            .map_err(|_| KeyStoreError)
    }

    fn clear(&self) -> Result<(), KeyStoreError> {
        match self.entry.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err(KeyStoreError),
        }
    }
}

/// Stands in when the Credential Manager cannot be opened, so every key action reports
/// `keystore_unavailable` instead of the app failing to start.
struct UnavailableKeyStore;

impl KeyStore for UnavailableKeyStore {
    fn get(&self) -> Result<Option<ApiKey>, KeyStoreError> {
        Err(KeyStoreError)
    }

    fn set(&self, _key: &ApiKey) -> Result<(), KeyStoreError> {
        Err(KeyStoreError)
    }

    fn clear(&self) -> Result<(), KeyStoreError> {
        Err(KeyStoreError)
    }
}

/// Makes the Windows Credential Manager the process default store; call once at start-up.
#[cfg(windows)]
pub fn install_default_store() {
    match windows_native_keyring_store::Store::new() {
        Ok(store) => keyring_core::set_default_store(store),
        Err(err) => log::warn!("Credential Manager store unavailable: {err}"),
    }
}

/// Other platforms have no Gemini key storage, so `production` answers `keystore_unavailable`.
#[cfg(not(windows))]
pub fn install_default_store() {}

/// The key store the app runs with: the Credential Manager, or an always-failing stand-in.
pub fn production() -> std::sync::Arc<dyn KeyStore> {
    match CredentialManagerStore::new() {
        Ok(store) => std::sync::Arc::new(store),
        Err(_) => std::sync::Arc::new(UnavailableKeyStore),
    }
}

/// An in-memory key store for tests of everything above the adapter.
#[derive(Default)]
pub struct MemoryKeyStore {
    key: Mutex<Option<String>>,
}

impl KeyStore for MemoryKeyStore {
    fn get(&self) -> Result<Option<ApiKey>, KeyStoreError> {
        let held = self.key.lock().unwrap();
        Ok(held.as_deref().and_then(|raw| ApiKey::new(raw).ok()))
    }

    fn set(&self, key: &ApiKey) -> Result<(), KeyStoreError> {
        *self.key.lock().unwrap() = Some(key.expose().to_owned());
        Ok(())
    }

    fn clear(&self) -> Result<(), KeyStoreError> {
        *self.key.lock().unwrap() = None;
        Ok(())
    }
}

#[cfg(test)]
#[path = "key_store.test.rs"]
mod tests;
