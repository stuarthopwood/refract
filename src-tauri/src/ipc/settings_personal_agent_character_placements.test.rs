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
    let dir = crate::test_scratch::path(format!("refract-placements-ipc-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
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

fn probe(events: &EventSink) -> Arc<StdMutex<Vec<Value>>> {
    let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
    let sink = emitted.clone();
    events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));
    emitted
}

#[test]
fn placement_accepts_row_and_footer_with_a_boolean() {
    for (wire, placement) in [("row", Placement::Row), ("footer", Placement::Footer)] {
        assert_eq!(
            parse_placement_args(&[json!(wire), json!(true)]).unwrap(),
            (placement, true)
        );
    }
}

#[test]
fn placement_rejects_corner_unknown_non_boolean_and_missing_arguments() {
    for args in [
        vec![json!("corner"), json!(true)],
        vec![json!("sidebar"), json!(true)],
        vec![json!(1), json!(true)],
        vec![json!("row"), json!("true")],
        vec![json!("row")],
        vec![],
    ] {
        let err = parse_placement_args(&args).expect_err("refused");
        assert_eq!(err.code, "invalid-argument");
    }
}

#[test]
fn size_accepts_each_placement_with_each_size() {
    for (wire, placement) in [
        ("corner", Placement::Corner),
        ("row", Placement::Row),
        ("footer", Placement::Footer),
    ] {
        for (size_wire, size) in [
            ("small", CharacterSize::Small),
            ("medium", CharacterSize::Medium),
            ("large", CharacterSize::Large),
        ] {
            assert_eq!(
                parse_size_args(&[json!(wire), json!(size_wire)]).unwrap(),
                (placement, size)
            );
        }
    }
}

#[test]
fn xlarge_is_accepted_for_the_corner_only() {
    assert_eq!(
        parse_size_args(&[json!("corner"), json!("xlarge")]).unwrap(),
        (Placement::Corner, CharacterSize::Xlarge)
    );
    for placement in ["row", "footer"] {
        let err = parse_size_args(&[json!(placement), json!("xlarge")]).expect_err("refused");
        assert_eq!(err.code, "invalid-argument", "{placement}");
    }
}

#[test]
fn size_rejects_unknown_placement_unknown_size_and_missing_arguments() {
    for args in [
        vec![json!("sidebar"), json!("small")],
        vec![json!("row"), json!("huge")],
        vec![json!("row"), json!(64)],
        vec![json!("row")],
        vec![],
    ] {
        let err = parse_size_args(&args).expect_err("refused");
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn a_valid_placement_call_persists_the_switch_and_emits_the_whole_row() {
    let (state, events) = make_state().await;
    let emitted = probe(&events);

    let result = settings_set_personal_agent_character_placement(
        state.clone(),
        vec![json!("footer"), json!(true)],
    )
    .await
    .expect("a known placement with a boolean is accepted");

    assert_eq!(result["personalAgentCharacterFooter"], json!(true));
    assert_eq!(result["personalAgentCharacterRow"], json!(false));
    let stored = state.settings.lock().await.get();
    assert!(stored.character_placements.footer && !stored.character_placements.row);
    assert!(
        stored.personal_agent_character,
        "the corner switch is untouched"
    );
    let emitted = emitted.lock().unwrap();
    assert_eq!(emitted.len(), 1, "exactly one settings:changed per call");
    assert_eq!(emitted[0], result);
}

#[tokio::test]
async fn a_valid_size_call_persists_the_size_and_emits_the_whole_row() {
    let (state, events) = make_state().await;
    let emitted = probe(&events);

    let result = settings_set_personal_agent_character_size(
        state.clone(),
        vec![json!("row"), json!("large")],
    )
    .await
    .expect("a known placement and size are accepted");

    assert_eq!(result["personalAgentCharacterRowSize"], json!("large"));
    assert_eq!(result["personalAgentCharacterCornerSize"], json!("medium"));
    assert_eq!(
        state
            .settings
            .lock()
            .await
            .get()
            .character_placements
            .row_size,
        CharacterSize::Large
    );
    let emitted = emitted.lock().unwrap();
    assert_eq!(emitted.len(), 1, "exactly one settings:changed per call");
    assert_eq!(emitted[0], result);
}

#[tokio::test]
async fn an_invalid_call_neither_changes_settings_nor_emits() {
    let (state, events) = make_state().await;
    let emitted = probe(&events);

    let placement_err = settings_set_personal_agent_character_placement(
        state.clone(),
        vec![json!("corner"), json!(true)],
    )
    .await
    .expect_err("the corner has its own switch");
    let size_err = settings_set_personal_agent_character_size(
        state.clone(),
        vec![json!("row"), json!("huge")],
    )
    .await
    .expect_err("an unknown size is refused");

    assert_eq!(placement_err.code, "invalid-argument");
    assert_eq!(size_err.code, "invalid-argument");
    let stored = state.settings.lock().await.get();
    assert!(!stored.character_placements.row && !stored.character_placements.footer);
    assert_eq!(stored.character_placements.row_size, CharacterSize::Medium);
    assert!(emitted.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_write_failure_is_reported_and_nothing_is_emitted() {
    let (state, events) = make_state().await;
    let emitted = probe(&events);
    // A directory where settings.json belongs makes the atomic rename fail.
    let file = state.data_dir.join("settings.json");
    let _ = std::fs::remove_file(&file);
    std::fs::create_dir(&file).expect("stand-in directory");

    let err =
        settings_set_personal_agent_character_size(state, vec![json!("footer"), json!("small")])
            .await
            .expect_err("the write must fail");

    assert_eq!(err.code, "settings-write-failed");
    assert!(emitted.lock().unwrap().is_empty());
}
