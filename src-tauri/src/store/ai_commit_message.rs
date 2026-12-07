// "Generate the commit message with AI", split out for the file-size cap.
// Off by default and absent from the file until the developer first sets it.
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "aiCommitMessage";

/// `None` when the key is absent or not a boolean, so an untouched file stays untouched.
pub(super) fn parse(object: &Map<String, Value>) -> Option<bool> {
    object.get(KEY).and_then(Value::as_bool)
}

pub(super) fn write(map: &mut Map<String, Value>, enabled: Option<bool>) {
    if let Some(enabled) = enabled {
        map.insert(KEY.to_string(), Value::Bool(enabled));
    }
}

impl SettingsStore {
    /// `settings.setAiCommitMessage(enabled)`: plain boolean.
    pub async fn set_ai_commit_message(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let next = Settings {
            ai_commit_message: Some(enabled),
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Read by `gitChanges.generateCommitMessage`; an unset setting is off.
    pub fn ai_commit_message_enabled(&self) -> bool {
        self.data.ai_commit_message == Some(true)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn object(value: Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn an_absent_or_non_boolean_value_stays_unset() {
        assert_eq!(parse(&object(json!({}))), None);
        assert_eq!(parse(&object(json!({ KEY: "on" }))), None);
    }

    #[test]
    fn a_stored_boolean_is_kept() {
        assert_eq!(parse(&object(json!({ KEY: true }))), Some(true));
        assert_eq!(parse(&object(json!({ KEY: false }))), Some(false));
    }

    #[test]
    fn an_unset_value_writes_no_key() {
        let mut map = Map::new();
        write(&mut map, None);
        assert!(map.is_empty());
    }

    #[tokio::test]
    async fn the_key_is_absent_until_set_then_persists_across_a_reopen() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut store = SettingsStore::open(dir.path()).await.expect("open");
        assert!(!store.ai_commit_message_enabled());
        let initial = serde_json::to_value(store.get()).expect("serialise");
        assert!(initial.get(KEY).is_none());
        let saved = store.set_ai_commit_message(true).await.expect("set");
        assert_eq!(saved.ai_commit_message, Some(true));
        assert!(store.ai_commit_message_enabled());
        let reopened = SettingsStore::open(dir.path()).await.expect("reopen");
        assert!(reopened.ai_commit_message_enabled());
        let wire = serde_json::to_value(reopened.get()).expect("serialise");
        assert_eq!(wire.get(KEY), Some(&json!(true)));
    }
}
