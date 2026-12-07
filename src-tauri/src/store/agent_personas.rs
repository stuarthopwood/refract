// Agent persona settings: the on/off switch and the tone of the names Refract gives agents.
// Child module of `settings.rs` for the size cap.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};
use crate::personas::Tone;

pub(super) const KEY: &str = "agentPersonas";
pub(super) const TONE_KEY: &str = "agentPersonaTone";

/// Both settings travel flat in `Settings`, under their own keys. A change applies to agents named
/// afterwards; a running agent keeps its persona.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentPersonaSettings {
    #[serde(rename = "agentPersonas")]
    pub enabled: bool,
    #[serde(rename = "agentPersonaTone")]
    pub tone: Tone,
}

impl Default for AgentPersonaSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            tone: Tone::Normal,
        }
    }
}

/// Defaults: on and Normal; an absent or invalid stored value reads as the default.
pub(super) fn parse(object: &Map<String, Value>) -> AgentPersonaSettings {
    let defaults = AgentPersonaSettings::default();
    AgentPersonaSettings {
        enabled: object
            .get(KEY)
            .and_then(Value::as_bool)
            .unwrap_or(defaults.enabled),
        tone: object
            .get(TONE_KEY)
            .and_then(Value::as_str)
            .and_then(|tone| tone.parse().ok())
            .unwrap_or(defaults.tone),
    }
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &AgentPersonaSettings) {
    map.insert(KEY.to_string(), Value::Bool(settings.enabled));
    map.insert(TONE_KEY.to_string(), Value::from(settings.tone.as_str()));
}

impl SettingsStore {
    /// `settings.setAgentPersonas(enabled)`: applies to agents named afterwards.
    pub async fn set_agent_personas(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let next = Settings {
            agent_personas: AgentPersonaSettings {
                enabled,
                ..self.data.agent_personas
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// `settings.setAgentPersonaTone(tone)`: applies to agents named afterwards.
    pub async fn set_agent_persona_tone(&mut self, tone: Tone) -> std::io::Result<Settings> {
        let next = Settings {
            agent_personas: AgentPersonaSettings {
                tone,
                ..self.data.agent_personas
            },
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
            crate::test_scratch::path(format!("refract-agent-personas-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    async fn open_with(raw: Value) -> SettingsStore {
        let dir = scratch_dir().await;
        tokio::fs::write(dir.join("settings.json"), raw.to_string())
            .await
            .unwrap();
        SettingsStore::open(&dir).await.unwrap()
    }

    #[tokio::test]
    async fn it_defaults_to_on_and_normal_and_writes_both_keys_to_the_wire() {
        let store = open_with(json!({})).await;
        let settings = store.get().agent_personas;
        assert!(settings.enabled);
        assert_eq!(settings.tone, Tone::Normal);
        let wire = serde_json::to_value(store.get()).unwrap();
        assert_eq!(wire[KEY], json!(true));
        assert_eq!(wire[TONE_KEY], json!("normal"));
    }

    #[tokio::test]
    async fn an_invalid_stored_value_reads_as_the_default() {
        for raw in [
            json!({ KEY: "yes", TONE_KEY: "loud" }),
            json!({ KEY: 0, TONE_KEY: 3 }),
            json!({ KEY: null, TONE_KEY: "Serious" }),
        ] {
            let store = open_with(raw.clone()).await;
            assert_eq!(
                store.get().agent_personas,
                AgentPersonaSettings::default(),
                "{raw}"
            );
        }
    }

    #[tokio::test]
    async fn one_invalid_value_does_not_reset_the_other() {
        let store = open_with(json!({ KEY: false, TONE_KEY: "loud" })).await;
        assert!(!store.get().agent_personas.enabled);
        assert_eq!(store.get().agent_personas.tone, Tone::Normal);
        let store = open_with(json!({ KEY: "off", TONE_KEY: "silly" })).await;
        assert!(store.get().agent_personas.enabled);
        assert_eq!(store.get().agent_personas.tone, Tone::Silly);
    }

    #[tokio::test]
    async fn both_values_survive_a_reopen_and_are_not_unrecognised_keys() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_agent_personas(false).await.unwrap();
        let saved = store.set_agent_persona_tone(Tone::Serious).await.unwrap();
        assert!(!saved.agent_personas.enabled);
        assert_eq!(saved.agent_personas.tone, Tone::Serious);

        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().agent_personas.enabled);
        assert_eq!(reopened.get().agent_personas.tone, Tone::Serious);
        let disk = reopened.serialize_for_disk();
        assert_eq!(disk[KEY], json!(false));
        assert_eq!(disk[TONE_KEY], json!("serious"));
        for key in [KEY, TONE_KEY] {
            assert!(!reopened.get().extra.contains_key(key), "{key}");
        }
    }

    #[tokio::test]
    async fn a_setter_leaves_the_other_value_and_the_director_settings_alone() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.set_director_strict(true).await.unwrap();
        store.set_agent_persona_tone(Tone::Silly).await.unwrap();
        let saved = store.set_agent_personas(false).await.unwrap();
        assert_eq!(saved.agent_personas.tone, Tone::Silly);
        assert!(saved.director.strict);
    }
}
