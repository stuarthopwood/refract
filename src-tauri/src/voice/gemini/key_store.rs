// Where the Gemini API key lives: Windows Credential Manager in production, memory in tests.
use std::collections::HashMap;
use std::sync::Mutex;

use keyring_core::Entry;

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
            Ok(secret) => Ok(ApiKey::new(&secret).ok()),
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
