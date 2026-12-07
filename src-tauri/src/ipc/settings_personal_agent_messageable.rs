// IPC handler for `settings.setPersonalAgentMessageable(enabled)`.
use serde_json::Value;

use super::settings::require_bool;
use super::{AppState, Dispatcher, HandlerFuture, IpcError};

const CHANNEL: &str = "settings.setPersonalAgentMessageable";

pub fn register(d: &mut Dispatcher) {
    // A string literal, so scripts/check-parity.mjs can see the registration.
    d.register(
        "settings.setPersonalAgentMessageable",
        settings_set_personal_agent_messageable,
    );
}

/// A non-boolean argument is an invalid-argument error, never coerced.
fn enabled_arg(args: &[Value]) -> Result<bool, IpcError> {
    require_bool(args, 0, CHANNEL, "enabled")
}

pub fn settings_set_personal_agent_messageable(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = enabled_arg(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_messageable(enabled)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::EventSink;
    use crate::session::SessionManager;
    use crate::store::registry::RegistryStore;
    use crate::store::settings::SettingsStore;
    use serde_json::json;
    use std::sync::{Arc, Mutex as StdMutex};
    use tokio::sync::Mutex as AsyncMutex;

    /// The returned sink shares its probe with the one inside the state's `SessionManager`.
    async fn make_state() -> (AppState, EventSink) {
        let dir =
            crate::test_scratch::path(format!("refract-messageable-ipc-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let registry = RegistryStore::open(&dir).await.expect("open registry");
        let settings = SettingsStore::open(&dir).await.expect("open settings");
        let registry = Arc::new(AsyncMutex::new(registry));
        let settings = Arc::new(AsyncMutex::new(settings));
        let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> =
            Arc::new(StdMutex::new(None));
        let events = EventSink::new(app_handle_slot.clone(), registry.clone());
        let session_manager =
            SessionManager::new(registry.clone(), settings.clone(), events.clone());
        let state = AppState {
            data_dir: dir,
            voice: crate::voice::test_support::inert(),
            registry,
            settings,
            app_handle: app_handle_slot,
            session_manager,
        };
        (state, events)
    }

    #[test]
    fn accepts_a_boolean() {
        assert!(enabled_arg(&[json!(true)]).unwrap());
        assert!(!enabled_arg(&[json!(false)]).unwrap());
    }

    #[test]
    fn rejects_non_booleans_and_a_missing_argument() {
        for bad in [json!("true"), json!(1), json!(null), json!({})] {
            assert!(enabled_arg(&[bad]).is_err());
        }
        assert!(enabled_arg(&[]).is_err());
    }

    #[tokio::test]
    async fn a_valid_call_persists_the_flag_and_emits_the_whole_settings_row() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        let result = settings_set_personal_agent_messageable(state.clone(), vec![json!(false)])
            .await
            .expect("a boolean is accepted");

        assert_eq!(result["personalAgentMessageable"], json!(false));
        assert!(!state.settings.lock().await.get().personal_agent_messageable);
        let emitted = emitted.lock().unwrap();
        assert_eq!(emitted.len(), 1, "exactly one settings:changed per call");
        assert_eq!(emitted[0], result);
    }

    #[tokio::test]
    async fn an_invalid_call_neither_changes_settings_nor_emits() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        let err = settings_set_personal_agent_messageable(state.clone(), vec![json!("no")])
            .await
            .expect_err("a non-boolean is refused");

        assert_eq!(err.code, "invalid-argument");
        assert!(state.settings.lock().await.get().personal_agent_messageable);
        assert!(emitted.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_write_failure_is_reported_and_nothing_is_emitted() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));
        // A directory where settings.json belongs makes the atomic rename fail.
        let file = state.data_dir.join("settings.json");
        let _ = std::fs::remove_file(&file);
        std::fs::create_dir(&file).expect("stand-in directory");

        let err = settings_set_personal_agent_messageable(state, vec![json!(false)])
            .await
            .expect_err("the write must fail");

        assert_eq!(err.code, "settings-write-failed");
        assert!(emitted.lock().unwrap().is_empty());
    }
}
