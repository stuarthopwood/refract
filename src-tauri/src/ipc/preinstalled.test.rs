// Tests for `preinstalled.rs`: the five channels, their refusals, and the re-filter of open agents.

use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state(label: &str) -> AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-ipc-preinstalled-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

async fn call(state: &AppState, channel: &str, args: Vec<Value>) -> Value {
    let mut dispatcher = Dispatcher::new();
    register(&mut dispatcher);
    dispatcher.dispatch(channel, state.clone(), args).await
}

fn names(envelope: &Value) -> Vec<String> {
    envelope["value"]
        .as_array()
        .expect("a list")
        .iter()
        .map(|c| c["name"].as_str().unwrap().to_string())
        .collect()
}

fn save_args(name: &str, prompt: &str) -> Vec<Value> {
    vec![json!({ "name": name, "description": "A macro", "prompt": prompt })]
}

#[tokio::test]
async fn list_offers_the_bundled_readme_marked_as_a_default() {
    let state = make_state("list").await;

    let envelope = call(&state, "preinstalled.commands.list", vec![]).await;

    assert_eq!(envelope["ok"], true);
    assert_eq!(envelope["value"][0]["name"], "readme");
    assert_eq!(envelope["value"][0]["origin"], "default");
    assert_eq!(envelope["value"][0]["enabled"], true);
    assert_eq!(envelope["value"][0]["edited"], false);
}

#[tokio::test]
async fn save_adds_a_user_command_and_returns_the_whole_list() {
    let state = make_state("save").await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    assert_eq!(names(&envelope), ["readme", "standup"]);
    assert_eq!(envelope["value"][1]["origin"], "user");
}

#[tokio::test]
async fn save_of_a_default_marks_it_edited_and_reset_restores_it() {
    let state = make_state("edit-reset").await;

    let saved = call(
        &state,
        "preinstalled.commands.save",
        save_args("readme", "Mine."),
    )
    .await;
    assert_eq!(saved["value"][0]["edited"], true);
    let reset = call(&state, "preinstalled.commands.reset", vec![json!("readme")]).await;

    assert_eq!(reset["value"][0]["edited"], false);
}

#[tokio::test]
async fn save_with_a_reserved_name_is_refused_and_writes_nothing() {
    let state = make_state("reserved").await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        save_args("new", "Go."),
    )
    .await;

    assert_eq!(envelope["ok"], false);
    assert_eq!(envelope["error"]["code"], "invalid-argument");
    let list = call(&state, "preinstalled.commands.list", vec![]).await;
    assert_eq!(names(&list), ["readme"]);
}

#[tokio::test]
async fn save_with_a_missing_field_is_an_invalid_argument() {
    let state = make_state("missing-field").await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        vec![json!({ "name": "standup" })],
    )
    .await;

    assert_eq!(envelope["error"]["code"], "invalid-argument");
}

#[tokio::test]
async fn set_enabled_turns_a_command_off_and_on() {
    let state = make_state("toggle").await;

    let off = call(
        &state,
        "preinstalled.commands.setEnabled",
        vec![json!("readme"), json!(false)],
    )
    .await;
    let on = call(
        &state,
        "preinstalled.commands.setEnabled",
        vec![json!("readme"), json!(true)],
    )
    .await;

    assert_eq!(off["value"][0]["enabled"], false);
    assert_eq!(on["value"][0]["enabled"], true);
}

#[tokio::test]
async fn remove_deletes_a_user_command_but_refuses_a_default() {
    let state = make_state("remove").await;
    call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    let refused = call(
        &state,
        "preinstalled.commands.remove",
        vec![json!("readme")],
    )
    .await;
    let removed = call(
        &state,
        "preinstalled.commands.remove",
        vec![json!("standup")],
    )
    .await;

    assert_eq!(refused["error"]["code"], "invalid-argument");
    assert_eq!(names(&removed), ["readme"]);
}

#[tokio::test]
async fn an_unreadable_manifest_is_reported_and_left_unchanged() {
    let state = make_state("unreadable").await;
    let file = state.data_dir.join("preinstalled").join("manifest.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, b"{ not json").unwrap();

    let listed = call(&state, "preinstalled.commands.list", vec![]).await;
    let saved = call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    assert_eq!(listed["error"]["code"], "preinstalled-unavailable");
    assert_eq!(saved["error"]["code"], "preinstalled-unavailable");
    assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");
}

#[tokio::test]
async fn a_name_an_open_agent_reports_as_a_builtin_is_refused() {
    let state = make_state("claimed").await;
    state
        .session_manager
        .get_or_create_agent("s1")
        .report_commands_for_test(vec![json!({ "name": "standup", "source": "builtin" })])
        .await;

    let envelope = call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    assert_eq!(envelope["error"]["code"], "invalid-argument");
}

#[tokio::test]
async fn a_mutation_re_filters_the_list_of_an_open_agent() {
    let state = make_state("refresh").await;
    let agent = state.session_manager.get_or_create_agent("s1");
    agent
        .report_commands_for_test(vec![json!({ "name": "review", "source": "file" })])
        .await;

    call(
        &state,
        "preinstalled.commands.save",
        save_args("standup", "Go."),
    )
    .await;

    let offered = agent.available_commands().await;
    let macro_entry = offered.iter().find(|c| c["name"] == "standup").unwrap();
    assert_eq!(macro_entry["source"], "preinstalled");
    call(
        &state,
        "preinstalled.commands.setEnabled",
        vec![json!("standup"), json!(false)],
    )
    .await;
    let offered = agent.available_commands().await;
    assert!(!offered.iter().any(|c| c["name"] == "standup"));
}
