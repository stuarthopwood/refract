// Automatic handoff switch (#2670); split out for the file-size cap (#806).
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "autoHandoff";

/// Default `true`: an absent or non-boolean value reads as on.
pub(super) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(true)
}

pub(super) fn write(map: &mut Map<String, Value>, enabled: bool) {
    map.insert(KEY.to_string(), json!(enabled));
}

impl SettingsStore {
    /// `settings.setAutoHandoff(enabled)`: plain boolean.
    pub async fn set_auto_handoff(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let next = Settings {
            auto_handoff: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "auto_handoff.test.rs"]
mod tests;
