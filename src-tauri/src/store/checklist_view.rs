// "Checklist view" setting (#2150): which tab the Checklist panel opens on.
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ChecklistView {
    Todo,
    Mine,
    All,
    Graph,
}

impl ChecklistView {
    pub fn parse_str(value: &str) -> Option<Self> {
        match value {
            "todo" => Some(Self::Todo),
            "mine" => Some(Self::Mine),
            "all" => Some(Self::All),
            "graph" => Some(Self::Graph),
            _ => None,
        }
    }
}

pub(super) const KEY: &str = "checklistView";

/// Default `Todo`: an absent or malformed value resets to it, never trusted.
pub(super) fn parse(object: &Map<String, Value>) -> ChecklistView {
    object
        .get(KEY)
        .and_then(|v| serde_json::from_value::<ChecklistView>(v.clone()).ok())
        .unwrap_or(ChecklistView::Todo)
}

pub(super) fn write(map: &mut Map<String, Value>, value: ChecklistView) {
    map.insert(KEY.to_string(), json!(value));
}

impl SettingsStore {
    /// `settings.setChecklistView(value)`: plain replace.
    pub async fn set_checklist_view(&mut self, value: ChecklistView) -> std::io::Result<Settings> {
        let next = Settings {
            checklist_view: value,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "checklist_view.test.rs"]
mod tests;
