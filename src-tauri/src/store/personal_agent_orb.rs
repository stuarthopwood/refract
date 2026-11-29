// Personal Agent orb switches, one per placement (#2061); split out for the file-size cap (#806).
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const CHAT_KEY: &str = "personalAgentOrbChat";
pub(super) const COMPOSER_KEY: &str = "personalAgentOrbComposer";
pub(super) const ROW_KEY: &str = "personalAgentOrbRow";

pub(super) fn parse(object: &Map<String, Value>, key: &str) -> bool {
    object.get(key).and_then(Value::as_bool).unwrap_or(true)
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &Settings) {
    map.insert(
        CHAT_KEY.to_string(),
        json!(settings.personal_agent_orb_chat),
    );
    map.insert(
        COMPOSER_KEY.to_string(),
        json!(settings.personal_agent_orb_composer),
    );
    map.insert(ROW_KEY.to_string(), json!(settings.personal_agent_orb_row));
}

impl SettingsStore {
    /// `settings.setPersonalAgentOrb(placement, enabled)`; an unknown placement is a no-op, the
    /// IPC handler validates it first.
    pub async fn set_personal_agent_orb(
        &mut self,
        placement: &str,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        match placement {
            "chat" => next.personal_agent_orb_chat = enabled,
            "composer" => next.personal_agent_orb_composer = enabled,
            "row" => next.personal_agent_orb_row = enabled,
            _ => return Ok(next),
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
        assert!(parse(&Map::new(), CHAT_KEY));
        for bad in [json!("false"), json!(0), json!(null), json!([]), json!({})] {
            let object = json!({ ROW_KEY: bad });
            assert!(parse(object.as_object().unwrap(), ROW_KEY), "{object}");
        }
    }

    #[test]
    fn parse_reads_an_explicit_false() {
        let object = json!({ COMPOSER_KEY: false });
        assert!(!parse(object.as_object().unwrap(), COMPOSER_KEY));
        assert!(parse(object.as_object().unwrap(), CHAT_KEY));
    }

    #[tokio::test]
    async fn a_file_without_the_keys_opens_with_every_placement_on() {
        let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        let settings = store.get();
        assert!(settings.personal_agent_orb_chat);
        assert!(settings.personal_agent_orb_composer);
        assert!(settings.personal_agent_orb_row);
    }

    #[tokio::test]
    async fn a_saved_false_round_trips_and_touches_only_its_placement() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store
            .set_personal_agent_orb("composer", false)
            .await
            .unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(reopened.get().personal_agent_orb_chat);
        assert!(!reopened.get().personal_agent_orb_composer);
        assert!(reopened.get().personal_agent_orb_row);
        let wire = serde_json::to_value(reopened.get()).unwrap();
        assert_eq!(wire[COMPOSER_KEY], json!(false));
        assert_eq!(wire[CHAT_KEY], json!(true));
        // A known key must never leak into the unrecognised-keys bag.
        for key in [CHAT_KEY, COMPOSER_KEY, ROW_KEY] {
            assert!(!reopened.get().extra.contains_key(key), "{key}");
        }
    }

    #[tokio::test]
    async fn an_unknown_placement_changes_nothing() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        let saved = store
            .set_personal_agent_orb("sidebar", false)
            .await
            .unwrap();
        assert!(saved.personal_agent_orb_chat && saved.personal_agent_orb_row);
    }
}
