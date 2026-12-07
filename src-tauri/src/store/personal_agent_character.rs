// Personal Agent corner-character switch (#2512); split out for the file-size cap (#806).
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "personalAgentCharacter";

/// Default on: an absent or non-boolean value reads as on.
pub(super) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(true)
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &Settings) {
    map.insert(KEY.to_string(), json!(settings.personal_agent_character));
}

impl SettingsStore {
    /// `settings.setPersonalAgentCharacter(enabled)`.
    pub async fn set_personal_agent_character(
        &mut self,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            personal_agent_character: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir = crate::test_scratch::path(format!("refract-character-{}", uuid::Uuid::new_v4()));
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
    async fn a_fresh_store_has_the_character_on() {
        let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        assert!(store.get().personal_agent_character);
    }

    #[tokio::test]
    async fn a_saved_false_round_trips_and_leaves_the_orb_switches_alone() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        let saved = store.set_personal_agent_character(false).await.unwrap();
        assert!(!saved.personal_agent_character);

        let reopened = SettingsStore::open(&dir).await.unwrap();
        let settings = reopened.get();
        assert!(!settings.personal_agent_character);
        assert!(settings.personal_agent_orb_composer && settings.personal_agent_orb_row);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!(false));
        let wire = serde_json::to_value(&settings).unwrap();
        assert_eq!(wire[KEY], json!(false));
        // A known key must never leak into the unrecognised-keys bag.
        assert!(!settings.extra.contains_key(KEY));
    }

    #[tokio::test]
    async fn turning_it_back_on_persists_true() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_personal_agent_character(false).await.unwrap();
        store.set_personal_agent_character(true).await.unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(reopened.get().personal_agent_character);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!(true));
    }
}
