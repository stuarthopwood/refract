// "Let other Sessions message the Personal Agent" switch.
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "personalAgentMessageable";

/// Default `true`: an absent or non-boolean value reads as on.
pub(super) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(true)
}

pub(super) fn write(map: &mut Map<String, Value>, enabled: bool) {
    map.insert(KEY.to_string(), json!(enabled));
}

impl SettingsStore {
    /// `settings.setPersonalAgentMessageable(enabled)`: plain boolean.
    pub async fn set_personal_agent_messageable(
        &mut self,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            personal_agent_messageable: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir =
            crate::test_scratch::path(format!("refract-messageable-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir)
            .await
            .expect("create scratch dir");
        dir
    }

    #[test]
    fn parse_defaults_to_on_when_absent_or_not_a_boolean() {
        assert!(parse(&Map::new()));
        for bad in [json!("false"), json!(0), json!(null), json!([]), json!({})] {
            let object = json!({ KEY: bad });
            assert!(parse(object.as_object().unwrap()), "{object}");
        }
    }

    #[test]
    fn parse_reads_an_explicit_false() {
        let object = json!({ KEY: false });
        assert!(!parse(object.as_object().unwrap()));
    }

    #[tokio::test]
    async fn a_file_without_the_key_opens_with_the_switch_on() {
        let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        assert!(store.get().personal_agent_messageable);
    }

    #[tokio::test]
    async fn a_saved_false_is_returned_persists_across_a_reopen_and_serialises_under_the_key() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        let saved = store.set_personal_agent_messageable(false).await.unwrap();
        assert!(!saved.personal_agent_messageable);

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().personal_agent_messageable);
        let wire = serde_json::to_value(reopened.get()).unwrap();
        assert_eq!(wire[KEY], json!(false));
        // A known key must never leak into the unrecognised-keys bag.
        assert!(!reopened.get().extra.contains_key(KEY));
    }

    #[tokio::test]
    async fn turning_it_back_on_is_persisted_too() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_personal_agent_messageable(false).await.unwrap();
        store.set_personal_agent_messageable(true).await.unwrap();
        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(reopened.get().personal_agent_messageable);
    }
}
