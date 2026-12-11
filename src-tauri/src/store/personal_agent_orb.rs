// Personal Agent orb switches for the composer and Session row (#2061); split out for the file-size cap (#806).
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const COMPOSER_KEY: &str = "personalAgentOrbComposer";
pub(super) const ROW_KEY: &str = "personalAgentOrbRow";
/// The retired per-reply orb switch. It stays out of the settings store's unknown-key bag so an
/// older file loads and the next write drops it, instead of carrying it forward forever.
pub(super) const RETIRED_CHAT_KEY: &str = "personalAgentOrbChat";

pub(super) fn parse(object: &Map<String, Value>, key: &str) -> bool {
    object.get(key).and_then(Value::as_bool).unwrap_or(true)
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &Settings) {
    map.insert(
        COMPOSER_KEY.to_string(),
        json!(settings.personal_agent_orb_composer),
    );
    map.insert(ROW_KEY.to_string(), json!(settings.personal_agent_orb_row));
}

/// Where the orb shows. Parsed once at the IPC boundary so the store never sees a free string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    Composer,
    Row,
}

impl Placement {
    pub fn from_wire(value: &str) -> Option<Self> {
        match value {
            "composer" => Some(Self::Composer),
            "row" => Some(Self::Row),
            _ => None,
        }
    }
}

impl SettingsStore {
    /// `settings.setPersonalAgentOrb(placement, enabled)`.
    pub async fn set_personal_agent_orb(
        &mut self,
        placement: Placement,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        match placement {
            Placement::Composer => next.personal_agent_orb_composer = enabled,
            Placement::Row => next.personal_agent_orb_row = enabled,
        }
        self.persist_whole(next).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir = crate::test_scratch::path(format!("refract-orb-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir)
            .await
            .expect("create scratch dir");
        dir
    }

    #[test]
    fn parse_defaults_to_on_when_absent_or_not_a_boolean() {
        assert!(parse(&Map::new(), COMPOSER_KEY));
        for bad in [json!("false"), json!(0), json!(null), json!([]), json!({})] {
            let object = json!({ ROW_KEY: bad });
            assert!(parse(object.as_object().unwrap(), ROW_KEY), "{object}");
        }
    }

    #[test]
    fn parse_reads_an_explicit_false() {
        let object = json!({ COMPOSER_KEY: false });
        assert!(!parse(object.as_object().unwrap(), COMPOSER_KEY));
        assert!(parse(object.as_object().unwrap(), ROW_KEY));
    }

    #[tokio::test]
    async fn a_file_without_the_keys_opens_with_every_placement_on() {
        let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        let settings = store.get();
        assert!(settings.personal_agent_orb_composer);
        assert!(settings.personal_agent_orb_row);
    }

    #[tokio::test]
    async fn a_saved_false_round_trips_and_touches_only_its_placement() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store
            .set_personal_agent_orb(Placement::Composer, false)
            .await
            .unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().personal_agent_orb_composer);
        assert!(reopened.get().personal_agent_orb_row);
        let wire = serde_json::to_value(reopened.get()).unwrap();
        assert_eq!(wire[COMPOSER_KEY], json!(false));
        assert_eq!(wire[ROW_KEY], json!(true));
        // A known key must never leak into the unrecognised-keys bag.
        for key in [COMPOSER_KEY, ROW_KEY] {
            assert!(!reopened.get().extra.contains_key(key), "{key}");
        }
    }

    #[tokio::test]
    async fn an_old_file_with_the_retired_chat_key_loads_and_the_next_write_drops_it() {
        let dir = scratch_dir().await;
        let old = json!({ "version": 1, RETIRED_CHAT_KEY: false, ROW_KEY: false });
        tokio::fs::write(dir.join("settings.json"), old.to_string())
            .await
            .unwrap();

        let mut store = SettingsStore::open(&dir).await.unwrap();
        assert!(!store.get().personal_agent_orb_row, "other keys still load");
        let wire = serde_json::to_value(store.get()).unwrap();
        assert!(wire.get(RETIRED_CHAT_KEY).is_none(), "not on the wire");

        store
            .set_personal_agent_orb(Placement::Composer, false)
            .await
            .unwrap();
        let on_disk: Value = serde_json::from_str(
            &tokio::fs::read_to_string(dir.join("settings.json"))
                .await
                .unwrap(),
        )
        .unwrap();
        assert!(on_disk.get(RETIRED_CHAT_KEY).is_none(), "dropped at write");
        assert_eq!(on_disk[ROW_KEY], json!(false));
    }

    #[test]
    fn from_wire_accepts_only_the_two_kept_placements() {
        assert_eq!(Placement::from_wire("composer"), Some(Placement::Composer));
        assert_eq!(Placement::from_wire("row"), Some(Placement::Row));
        assert_eq!(Placement::from_wire("chat"), None);
        assert_eq!(Placement::from_wire("sidebar"), None);
    }
}
