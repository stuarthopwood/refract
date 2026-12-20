// `settings.setChecklistShowCompleted`: persists, emits the whole settings row, refuses non-booleans.
use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use serde_json::json;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state() -> (AppState, EventSink) {
    let dir = crate::test_scratch::path(format!(
        "refract-checklist-show-completed-ipc-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = Arc::new(AsyncMutex::new(RegistryStore::open(&dir).await.unwrap()));
    let settings = Arc::new(AsyncMutex::new(SettingsStore::open(&dir).await.unwrap()));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events.clone());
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
async fn a_valid_call_persists_the_flag_and_emits_the_whole_settings_row() {
    let (state, events) = make_state().await;
    let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
    let sink = emitted.clone();
    events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

    let result = settings_set_checklist_show_completed(state.clone(), vec![json!(true)])
        .await
        .expect("a boolean is accepted");

    assert_eq!(result["checklistShowCompleted"], json!(true));
    assert!(state.settings.lock().await.get().checklist_show_completed);
    let emitted = emitted.lock().unwrap();
    assert_eq!(emitted.len(), 1, "exactly one settings:changed per call");
    assert_eq!(emitted[0], result);
}

#[tokio::test]
async fn a_non_boolean_or_missing_argument_changes_nothing_and_emits_nothing() {
    let (state, events) = make_state().await;
    let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
    let sink = emitted.clone();
    events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

    for args in [vec![json!("x")], vec![json!(1)], vec![json!(null)], vec![]] {
        let err = settings_set_checklist_show_completed(state.clone(), args)
            .await
            .expect_err("refused");
        assert_eq!(err.code, "invalid-argument");
    }
    assert!(!state.settings.lock().await.get().checklist_show_completed);
    assert!(emitted.lock().unwrap().is_empty());
}
