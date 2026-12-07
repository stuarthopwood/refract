// "Let other Sessions message the Personal Agent" switch.
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(in crate::store::settings) const KEY: &str = "personalAgentMessageable";

/// Default `true`: an absent or non-boolean value reads as on.
pub(in crate::store::settings) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(true)
}

pub(in crate::store::settings) fn write(map: &mut Map<String, Value>, enabled: bool) {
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
#[path = "personal_agent_messageable.test.rs"]
mod tests;
