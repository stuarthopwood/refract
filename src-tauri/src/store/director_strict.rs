// "Strict Director" switch (#2672, ADR 0025): shrinks a Director launch's tool list to task, wait and
// todo. Child module of `settings.rs` for the size cap (#806).
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "directorStrict";

/// Default `false`: an absent or non-boolean value reads as off.
pub(super) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(false)
}

pub(super) fn write(map: &mut Map<String, Value>, strict: bool) {
    map.insert(KEY.to_string(), Value::Bool(strict));
}

impl SettingsStore {
    /// `settings.setDirectorStrict(enabled)`: plain boolean; applies from the next Director launch.
    pub async fn set_director_strict(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let next = Settings {
            director_strict: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir =
            crate::test_scratch::path(format!("refract-director-strict-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    #[tokio::test]
    async fn it_defaults_to_off_and_a_non_boolean_reads_as_off() {
        for raw in [json!({}), json!({ KEY: "yes" }), json!({ KEY: 1 })] {
            let dir = scratch_dir().await;
            tokio::fs::write(dir.join("settings.json"), raw.to_string())
                .await
                .unwrap();
            let store = SettingsStore::open(&dir).await.unwrap();
            assert!(!store.get().director_strict, "{raw}");
        }
    }

    #[tokio::test]
    async fn turning_it_on_survives_a_reopen_and_is_not_an_unrecognised_key() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(reopened.get().director_strict);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!(true));
        assert_eq!(
            serde_json::to_value(reopened.get()).unwrap()[KEY],
            json!(true)
        );
        assert!(!reopened.get().extra.contains_key(KEY));
    }

    #[tokio::test]
    async fn turning_it_back_off_persists_false() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();
        store.set_director_strict(false).await.unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().director_strict);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!(false));
    }
}
