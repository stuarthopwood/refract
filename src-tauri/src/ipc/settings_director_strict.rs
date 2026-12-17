// IPC handler for `settings.setDirectorStrict`. Own file to respect the 600-line cap.
use serde_json::Value;

use super::settings::require_bool;
use super::{AppState, Dispatcher, HandlerFuture};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setDirectorStrict", settings_set_director_strict);
}

pub fn settings_set_director_strict(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = require_bool(&args, 0, "settings.setDirectorStrict", "enabled")?;
        let value = state
            .settings
            .lock()
            .await
            .set_director_strict(enabled)
            .await
            .map_err(|err| super::IpcError::new("git-failed", err.to_string()))?;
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

    async fn make_state() -> AppState {
        let dir = crate::test_scratch::path(format!(
            "refract-director-strict-ipc-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let registry = RegistryStore::open(&dir).await.expect("open registry");
        let settings = SettingsStore::open(&dir).await.expect("open settings");
        let registry = Arc::new(AsyncMutex::new(registry));
        let settings = Arc::new(AsyncMutex::new(settings));
        let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> =
            Arc::new(StdMutex::new(None));
        let events = EventSink::new(app_handle_slot.clone(), registry.clone());
        let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
        AppState {
            data_dir: dir,
            voice: crate::voice::test_support::inert(),
            key_store: crate::voice::test_support::memory_keys(),
            registry,
            settings,
            app_handle: app_handle_slot,
            session_manager,
        }
    }

    #[tokio::test]
    async fn a_non_boolean_or_missing_argument_is_rejected_and_leaves_settings_unchanged() {
        for args in [
            vec![json!("yes")],
            vec![json!(1)],
            vec![json!(null)],
            vec![],
        ] {
            let state = make_state().await;
            let err = settings_set_director_strict(state.clone(), args.clone())
                .await
                .expect_err("a non-boolean must be rejected");
            assert_eq!(err.code, "invalid-argument", "{args:?}");
            assert!(!state.settings.lock().await.get().director.strict);
        }
    }

    #[tokio::test]
    async fn a_boolean_is_stored_and_returned_under_director_strict() {
        let state = make_state().await;
        let result = settings_set_director_strict(state.clone(), vec![json!(true)])
            .await
            .expect("a boolean must be accepted");
        assert_eq!(result["directorStrict"], json!(true));
        assert!(state.settings.lock().await.get().director.strict);
    }
}
