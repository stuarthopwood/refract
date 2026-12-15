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
        "refract-director-mcp-allow-ipc-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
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
async fn anything_but_a_list_of_mcp_tool_names_is_rejected_and_leaves_settings_unchanged() {
    let too_long = format!("mcp__{}", "a".repeat(MAX_ALLOW_NAME_LEN));
    let too_many: Vec<Value> = (0..=MAX_ALLOW_NAMES)
        .map(|n| json!(format!("mcp__s__{n}")))
        .collect();
    for args in [
        vec![],
        vec![json!("mcp__a__b")],
        vec![json!(null)],
        vec![json!(["mcp__a__b", 7])],
        vec![json!(["bash"])],
        vec![json!([""])],
        vec![json!([too_long])],
        vec![json!(too_many)],
    ] {
        let state = make_state().await;
        let err = settings_set_director_mcp_allow(state.clone(), args.clone())
            .await
            .expect_err("a malformed list must be rejected");
        assert_eq!(err.code, "invalid-argument");
        assert!(state
            .settings
            .lock()
            .await
            .get()
            .director
            .mcp_allow
            .is_empty());
    }
}

#[tokio::test]
async fn names_are_stored_trimmed_and_once_and_returned_under_director_mcp_allow() {
    let state = make_state().await;
    let result = settings_set_director_mcp_allow(
        state.clone(),
        vec![json!([" mcp__a__b ", "mcp__c__d", "mcp__a__b"])],
    )
    .await
    .expect("a list of names must be accepted");

    assert_eq!(
        result["directorMcpAllow"],
        json!(["mcp__a__b", "mcp__c__d"])
    );
    assert_eq!(
        state.settings.lock().await.get().director.mcp_allow,
        ["mcp__a__b", "mcp__c__d"]
    );
}

#[tokio::test]
async fn an_empty_list_clears_the_allow_list_and_leaves_strict_alone() {
    let state = make_state().await;
    {
        let mut settings = state.settings.lock().await;
        settings.set_director_strict(true).await.unwrap();
        settings
            .set_director_mcp_allow(vec!["mcp__a__b".into()])
            .await
            .unwrap();
    }

    settings_set_director_mcp_allow(state.clone(), vec![json!([])])
        .await
        .expect("an empty list is a valid replacement");

    let settings = state.settings.lock().await.get();
    assert!(settings.director.mcp_allow.is_empty());
    assert!(settings.director.strict);
}
