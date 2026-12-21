// Personal Agent corner-character switch (#2512); split out for the file-size cap (#806).
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};
use crate::avatar::manifest::DEFAULT_CHARACTER_ID;

// Nested here so `settings.rs` stays under the size cap.
#[path = "personal_agent_character_placements.rs"]
pub mod placements;

pub(super) const KEY: &str = "personalAgentCharacter";
pub(super) const ID_KEY: &str = "personalAgentCharacterId";

/// Default on: an absent or non-boolean value reads as on.
pub(super) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(true)
}

/// The character id rule: 1 to 40 of `a-z`, `0-9` and `-`, starting with a letter or digit.
pub(crate) fn is_valid_id(id: &str) -> bool {
    (1..=40).contains(&id.len())
        && id.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// An absent, non-string or malformed stored id reads as the default character. A well-formed
/// id is kept even when no such character exists now, so a returning user pack is not lost
/// (FR-065); only `avatar.getManifest` resolves it.
pub(super) fn parse_id(object: &Map<String, Value>) -> String {
    object
        .get(ID_KEY)
        .and_then(Value::as_str)
        .filter(|id| is_valid_id(id))
        .unwrap_or(DEFAULT_CHARACTER_ID)
        .to_string()
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &Settings) {
    map.insert(KEY.to_string(), json!(settings.personal_agent_character));
    map.insert(
        ID_KEY.to_string(),
        json!(settings.personal_agent_character_id),
    );
    placements::write(map, &settings.character_placements);
}

impl SettingsStore {
    /// The stored character id, without cloning the whole `Settings` just to read it.
    pub fn personal_agent_character_id(&self) -> &str {
        &self.data.personal_agent_character_id
    }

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

    /// `settings.setPersonalAgentCharacterId(id)`; the caller has checked the id is bundled.
    pub async fn set_personal_agent_character_id(&mut self, id: &str) -> std::io::Result<Settings> {
        let next = Settings {
            personal_agent_character_id: id.to_string(),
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

    #[test]
    fn parse_id_defaults_to_bolt_and_maps_malformed_values_to_it() {
        assert_eq!(parse_id(&Map::new()), "bot-1");
        for bad in [
            json!("Skippy"),
            json!("has space"),
            json!("../escape"),
            json!("-leading-dash"),
            json!("a".repeat(41)),
            json!(""),
            json!(3),
            json!(null),
        ] {
            let object = json!({ ID_KEY: bad });
            assert_eq!(parse_id(object.as_object().unwrap()), "bot-1", "{object}");
        }
        let object = json!({ ID_KEY: "girl-1" });
        assert_eq!(parse_id(object.as_object().unwrap()), "girl-1");
    }

    #[test]
    fn parse_id_keeps_a_well_formed_user_pack_id_so_a_returning_pack_is_not_lost() {
        // FR-065: the store cannot see the packs, so it keeps anything that passes the id rule.
        let longest = "a".repeat(40);
        for kept in ["my-pack", "9-lives", longest.as_str()] {
            let object = json!({ ID_KEY: kept });
            assert_eq!(parse_id(object.as_object().unwrap()), kept);
        }
    }

    #[tokio::test]
    async fn a_fresh_store_picks_bolt() {
        let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        assert_eq!(store.get().personal_agent_character_id, "bot-1");
    }

    #[tokio::test]
    async fn a_saved_id_round_trips_and_leaves_the_switch_alone() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_personal_agent_character(false).await.unwrap();
        let saved = store
            .set_personal_agent_character_id("holo-1")
            .await
            .unwrap();
        assert_eq!(saved.personal_agent_character_id, "holo-1");

        let reopened = SettingsStore::open(&dir).await.unwrap();
        let settings = reopened.get();
        assert_eq!(settings.personal_agent_character_id, "holo-1");
        assert!(!settings.personal_agent_character);
        assert_eq!(reopened.serialize_for_disk()[ID_KEY], json!("holo-1"));
        let wire = serde_json::to_value(&settings).unwrap();
        assert_eq!(wire[ID_KEY], json!("holo-1"));
        assert!(!settings.extra.contains_key(ID_KEY));
    }

    #[tokio::test]
    async fn a_stored_malformed_id_reads_as_bolt() {
        let dir = scratch_dir().await;
        tokio::fs::write(
            dir.join("settings.json"),
            json!({ ID_KEY: "Not An Id" }).to_string(),
        )
        .await
        .unwrap();
        let store = SettingsStore::open(&dir).await.unwrap();
        assert_eq!(store.get().personal_agent_character_id, "bot-1");
        assert!(store.get().personal_agent_character);
    }

    #[tokio::test]
    async fn a_stored_user_pack_id_survives_open_and_is_not_rewritten() {
        let dir = scratch_dir().await;
        let file = dir.join("settings.json");
        let stored = json!({ ID_KEY: "my-pack" }).to_string();
        tokio::fs::write(&file, &stored).await.unwrap();

        let store = SettingsStore::open(&dir).await.unwrap();

        assert_eq!(store.get().personal_agent_character_id, "my-pack");
        assert_eq!(tokio::fs::read_to_string(&file).await.unwrap(), stored);
    }
}
