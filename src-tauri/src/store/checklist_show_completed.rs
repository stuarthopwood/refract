// "Show completed" setting: whether the Mine and All checklist tabs list completed steps.
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "checklistShowCompleted";

/// Default `false`: an absent or non-boolean value resets to it, never trusted.
pub(super) fn parse(object: &Map<String, Value>) -> bool {
    object.get(KEY).and_then(Value::as_bool).unwrap_or(false)
}

pub(super) fn write(map: &mut Map<String, Value>, value: bool) {
    map.insert(KEY.to_string(), json!(value));
}

impl SettingsStore {
    /// `settings.setChecklistShowCompleted(enabled)`: plain replace.
    pub async fn set_checklist_show_completed(
        &mut self,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            checklist_show_completed: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "checklist_show_completed.test.rs"]
mod tests;
