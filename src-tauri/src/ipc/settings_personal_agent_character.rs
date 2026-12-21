// IPC handlers for `settings.setPersonalAgentCharacter(enabled)` and
// `settings.setPersonalAgentCharacterId(id)` (#2512).
use serde_json::Value;

use super::avatar::is_selectable_character;
use super::settings::require_bool;
use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    // A string literal, so scripts/check-parity.mjs can see the registration.
    d.register(
        "settings.setPersonalAgentCharacter",
        settings_set_personal_agent_character,
    );
    d.register(
        "settings.setPersonalAgentCharacterId",
        settings_set_personal_agent_character_id,
    );
}

pub fn settings_set_personal_agent_character(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = require_bool(&args, 0, "settings.setPersonalAgentCharacter", "enabled")?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_character(enabled)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

pub fn settings_set_personal_agent_character_id(
    state: AppState,
    args: Vec<Value>,
) -> HandlerFuture {
    Box::pin(async move {
        let id = match arg_str(&args, 0) {
            Some(id) if is_selectable_character(&state.data_dir, id).await? => id.to_string(),
            _ => {
                return Err(invalid_argument(
                    "settings.setPersonalAgentCharacterId expects the id of a bundled character or a valid user pack",
                ))
            }
        };
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_character_id(&id)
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
    use crate::avatar::test_support::write_user_pack;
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
            crate::test_scratch::path(format!("refract-character-ipc-{}", uuid::Uuid::new_v4()));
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
            key_store: crate::voice::test_support::memory_keys(),
            registry,
            settings,
            app_handle: app_handle_slot,
            session_manager,
        };
        (state, events)
    }

    #[tokio::test]
    async fn a_non_boolean_or_missing_argument_is_refused_without_a_write_or_an_event() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        for args in [
            vec![json!("false")],
            vec![json!(0)],
            vec![json!(null)],
            vec![],
        ] {
            let err = settings_set_personal_agent_character(state.clone(), args.clone())
                .await
                .expect_err("only a boolean is accepted");
            assert_eq!(err.code, "invalid-argument", "{args:?}");
        }
        assert!(state.settings.lock().await.get().personal_agent_character);
        assert!(emitted.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_boolean_persists_and_emits_the_whole_settings_row_once() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        let result = settings_set_personal_agent_character(state.clone(), vec![json!(false)])
            .await
            .expect("a boolean is accepted");

        assert_eq!(result["personalAgentCharacter"], json!(false));
        assert!(!state.settings.lock().await.get().personal_agent_character);
        let emitted = emitted.lock().unwrap();
        assert_eq!(emitted.len(), 1, "exactly one settings:changed per call");
        assert_eq!(emitted[0], result);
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

        let err = settings_set_personal_agent_character(state, vec![json!(false)])
            .await
            .expect_err("the write must fail");

        assert_eq!(err.code, "settings-write-failed");
        assert!(emitted.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn an_unknown_or_non_string_id_is_refused_without_a_write_or_an_event() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        for args in [
            vec![json!("skippy")],
            vec![json!("")],
            vec![json!("BOT-2")],
            vec![json!(1)],
            vec![json!(null)],
            vec![],
        ] {
            let err = settings_set_personal_agent_character_id(state.clone(), args.clone())
                .await
                .expect_err("only a bundled id is accepted");
            assert_eq!(err.code, "invalid-argument", "{args:?}");
        }
        assert_eq!(
            state
                .settings
                .lock()
                .await
                .get()
                .personal_agent_character_id,
            "bot-1"
        );
        assert!(emitted.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_bundled_id_persists_and_emits_the_whole_settings_row_once() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        let result = settings_set_personal_agent_character_id(state.clone(), vec![json!("girl-1")])
            .await
            .expect("a bundled id is accepted");

        assert_eq!(result["personalAgentCharacterId"], json!("girl-1"));
        assert_eq!(
            state
                .settings
                .lock()
                .await
                .get()
                .personal_agent_character_id,
            "girl-1"
        );
        let emitted = emitted.lock().unwrap();
        assert_eq!(emitted.len(), 1, "exactly one settings:changed per call");
        assert_eq!(emitted[0], result);
    }

    #[tokio::test]
    async fn a_pack_that_scans_valid_is_accepted_and_one_that_does_not_is_refused() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));
        let dir = write_user_pack(&state.data_dir, "my-pack");
        std::fs::write(dir.join("manifest.json"), "{ not json").unwrap();
        write_user_pack(&state.data_dir, "good-pack");

        for id in ["my-pack", "missing-pack"] {
            let err = settings_set_personal_agent_character_id(state.clone(), vec![json!(id)])
                .await
                .expect_err("an invalid or absent pack is refused");
            assert_eq!(err.code, "invalid-argument", "{id}");
        }
        assert!(emitted.lock().unwrap().is_empty());

        let result =
            settings_set_personal_agent_character_id(state.clone(), vec![json!("good-pack")])
                .await
                .expect("a valid pack is accepted");

        assert_eq!(result["personalAgentCharacterId"], json!("good-pack"));
        assert_eq!(
            state
                .settings
                .lock()
                .await
                .get()
                .personal_agent_character_id,
            "good-pack"
        );
        assert_eq!(emitted.lock().unwrap().len(), 1);
    }
}
