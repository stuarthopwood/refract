// IPC handler for `settings.setPersonalAgentOrb(placement, enabled)` (#2061).
use serde_json::Value;

use super::settings::require_bool;
use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::store::settings::personal_agent_orb::Placement;

const CHANNEL: &str = "settings.setPersonalAgentOrb";

pub fn register(d: &mut Dispatcher) {
    // A string literal, so scripts/check-parity.mjs can see the registration.
    d.register(
        "settings.setPersonalAgentOrb",
        settings_set_personal_agent_orb,
    );
}

/// An unknown placement or a non-boolean flag is an invalid-argument error, never coerced.
fn parse_args(args: &[Value]) -> Result<(Placement, bool), IpcError> {
    let Some(placement) = arg_str(args, 0).and_then(Placement::from_wire) else {
        return Err(invalid_argument(format!(
            "{CHANNEL} expects placement 'composer' | 'row'"
        )));
    };
    let enabled = require_bool(args, 1, CHANNEL, "enabled")?;
    Ok((placement, enabled))
}

pub fn settings_set_personal_agent_orb(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (placement, enabled) = parse_args(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_orb(placement, enabled)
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
        let dir = crate::test_scratch::path(format!("refract-orb-ipc-{}", uuid::Uuid::new_v4()));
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

    #[test]
    fn accepts_each_known_placement_with_a_boolean() {
        for (wire, placement) in [("composer", Placement::Composer), ("row", Placement::Row)] {
            assert_eq!(
                parse_args(&[json!(wire), json!(false)]).unwrap(),
                (placement, false)
            );
        }
    }

    #[test]
    fn rejects_an_unknown_placement_a_non_boolean_and_missing_arguments() {
        assert!(parse_args(&[json!("sidebar"), json!(true)]).is_err());
        assert!(
            parse_args(&[json!("chat"), json!(true)]).is_err(),
            "retired"
        );
        assert!(parse_args(&[json!(1), json!(true)]).is_err());
        assert!(parse_args(&[json!("row"), json!("true")]).is_err());
        assert!(parse_args(&[json!("row")]).is_err());
        assert!(parse_args(&[]).is_err());
    }

    #[tokio::test]
    async fn a_valid_call_persists_the_flag_and_emits_the_whole_settings_row() {
        let (state, events) = make_state().await;
        let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
        let sink = emitted.clone();
        events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

        let result =
            settings_set_personal_agent_orb(state.clone(), vec![json!("row"), json!(false)])
                .await
                .expect("a known placement with a boolean is accepted");

        assert_eq!(result["personalAgentOrbRow"], json!(false));
        assert!(result.get("personalAgentOrbChat").is_none());
        let stored = state.settings.lock().await.get();
        assert!(!stored.personal_agent_orb_row);
        assert!(stored.personal_agent_orb_composer && stored.personal_agent_character);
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

        let err =
            settings_set_personal_agent_orb(state.clone(), vec![json!("sidebar"), json!(false)])
                .await
                .expect_err("an unknown placement is refused");

        assert_eq!(err.code, "invalid-argument");
        assert!(state.settings.lock().await.get().personal_agent_orb_row);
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

        let err = settings_set_personal_agent_orb(state, vec![json!("composer"), json!(false)])
            .await
            .expect_err("the write must fail");

        assert_eq!(err.code, "settings-write-failed");
        assert!(emitted.lock().unwrap().is_empty());
    }
}
