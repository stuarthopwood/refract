// IPC handlers for `settings.setAgentPersonas` and `settings.setAgentPersonaTone`. Own file to
// respect the 600-line cap of `settings.rs`.
use serde_json::Value;

use crate::personas::Tone;

use super::settings::require_bool;
use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setAgentPersonas", settings_set_agent_personas);
    d.register(
        "settings.setAgentPersonaTone",
        settings_set_agent_persona_tone,
    );
}

pub fn settings_set_agent_personas(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = require_bool(&args, 0, "settings.setAgentPersonas", "enabled")?;
        let value = state
            .settings
            .lock()
            .await
            .set_agent_personas(enabled)
            .await
            .map_err(|err| IpcError::new("git-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

pub fn settings_set_agent_persona_tone(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let tone = arg_str(&args, 0)
            .and_then(|tone| tone.parse::<Tone>().ok())
            .ok_or_else(|| {
                invalid_argument(
                    "settings.setAgentPersonaTone expects \"serious\", \"normal\" or \"silly\"",
                )
            })?;
        let value = state
            .settings
            .lock()
            .await
            .set_agent_persona_tone(tone)
            .await
            .map_err(|err| IpcError::new("git-failed", err.to_string()))?;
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
            "refract-agent-personas-ipc-{}",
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
    async fn a_non_boolean_or_missing_switch_is_rejected_and_leaves_settings_unchanged() {
        for args in [
            vec![json!("yes")],
            vec![json!(0)],
            vec![json!(null)],
            vec![],
        ] {
            let state = make_state().await;
            let err = settings_set_agent_personas(state.clone(), args.clone())
                .await
                .expect_err("a non-boolean must be rejected");
            assert_eq!(err.code, "invalid-argument", "{args:?}");
            assert!(state.settings.lock().await.get().agent_personas.enabled);
        }
    }

    #[tokio::test]
    async fn the_switch_is_stored_and_returned_under_agent_personas() {
        let state = make_state().await;
        let result = settings_set_agent_personas(state.clone(), vec![json!(false)])
            .await
            .expect("a boolean must be accepted");
        assert_eq!(result["agentPersonas"], json!(false));
        assert_eq!(result["agentPersonaTone"], json!("normal"));
        assert!(!state.settings.lock().await.get().agent_personas.enabled);
    }

    #[tokio::test]
    async fn an_unknown_wrong_cased_or_missing_tone_is_rejected_and_leaves_settings_unchanged() {
        for args in [
            vec![json!("loud")],
            vec![json!("Silly")],
            vec![json!("")],
            vec![json!(true)],
            vec![json!(null)],
            vec![],
        ] {
            let state = make_state().await;
            let err = settings_set_agent_persona_tone(state.clone(), args.clone())
                .await
                .expect_err("an unknown tone must be rejected");
            assert_eq!(err.code, "invalid-argument", "{args:?}");
            assert_eq!(
                state.settings.lock().await.get().agent_personas.tone,
                Tone::Normal
            );
        }
    }

    #[tokio::test]
    async fn each_known_tone_is_stored_and_returned_under_agent_persona_tone() {
        for tone in Tone::ALL {
            let state = make_state().await;
            let result = settings_set_agent_persona_tone(state.clone(), vec![json!(tone.as_str())])
                .await
                .expect("a known tone must be accepted");
            assert_eq!(result["agentPersonaTone"], json!(tone.as_str()));
            assert_eq!(state.settings.lock().await.get().agent_personas.tone, tone);
        }
    }
}
