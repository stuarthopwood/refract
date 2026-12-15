use std::sync::{Arc, Mutex as StdMutex};

use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository};
use crate::store::settings::SettingsStore;

async fn make_state() -> (AppState, EventSink) {
    let dir = crate::test_scratch::path(format!("refract-mcp-ipc-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = Arc::new(AsyncMutex::new(RegistryStore::open(&dir).await.unwrap()));
    let settings = Arc::new(AsyncMutex::new(SettingsStore::open(&dir).await.unwrap()));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events.clone());
    let state = AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: slot,
        session_manager,
    };
    (state, events)
}

async fn add_project(state: &AppState, id: &str) {
    let repository = Repository {
        id: id.to_string(),
        path: state.data_dir.to_string_lossy().into_owned(),
        name: id.to_string(),
        default_branch: "main".to_string(),
        added_at: "2026-01-01T00:00:00.000Z".to_string(),
        color: None,
        mcp_policy: None,
        restricted_folders: Vec::new(),
        trusted: false,
    };
    state
        .registry
        .lock()
        .await
        .add_repository(repository)
        .await
        .unwrap();
}

#[tokio::test]
async fn set_writes_the_global_default_and_emits_settings() {
    let (state, events) = make_state().await;
    let emitted: Arc<StdMutex<Vec<Value>>> = Arc::default();
    let sink = emitted.clone();
    events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));

    let result = settings_mcp_policy_set(
        state.clone(),
        vec![json!("alpha"), json!("enabled"), json!(false)],
    )
    .await
    .unwrap();

    assert_eq!(result["mcpPolicy"]["alpha"]["enabled"], json!(false));
    let stored = state.settings.lock().await.get().mcp_policy;
    assert_eq!(stored.for_server("alpha").enabled, Some(false));
    assert_eq!(emitted.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn turning_a_global_switch_back_on_drops_the_entry() {
    let (state, _) = make_state().await;
    for on in [false, true] {
        settings_mcp_policy_set(
            state.clone(),
            vec![json!("a"), json!("instructions"), json!(on)],
        )
        .await
        .unwrap();
    }
    assert!(state
        .settings
        .lock()
        .await
        .get()
        .mcp_policy
        .servers
        .is_empty());
}

#[tokio::test]
async fn a_project_set_keeps_the_global_value_of_the_other_switch() {
    let (state, _) = make_state().await;
    add_project(&state, "p1").await;
    settings_mcp_policy_set(
        state.clone(),
        vec![json!("a"), json!("instructions"), json!(false)],
    )
    .await
    .unwrap();

    let repo = settings_mcp_policy_project_set(
        state.clone(),
        vec![json!("p1"), json!("a"), json!("enabled"), json!(true)],
    )
    .await
    .unwrap();

    assert_eq!(
        repo["mcpPolicy"]["a"],
        json!({ "enabled": true, "instructions": false })
    );
}

#[tokio::test]
async fn clear_returns_the_project_to_the_global_default() {
    let (state, _) = make_state().await;
    add_project(&state, "p1").await;
    settings_mcp_policy_project_set(
        state.clone(),
        vec![json!("p1"), json!("a"), json!("enabled"), json!(false)],
    )
    .await
    .unwrap();

    let repo = settings_mcp_policy_project_clear(state.clone(), vec![json!("p1")])
        .await
        .unwrap();

    assert!(repo.get("mcpPolicy").is_none());
    let reply = build_reply(
        &state,
        Some("p1"),
        None,
        &tool_counts::ToolCounts::default(),
    )
    .await
    .unwrap();
    assert!(reply.projects.is_empty());
}

#[tokio::test]
async fn bad_arguments_and_unknown_projects_are_refused() {
    let (state, _) = make_state().await;
    let bad = [
        vec![json!("a"), json!("sideways"), json!(true)],
        vec![json!("a"), json!("enabled"), json!("yes")],
        vec![json!(""), json!("enabled"), json!(true)],
        vec![],
    ];
    for args in bad {
        let err = settings_mcp_policy_set(state.clone(), args)
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
    let err = settings_mcp_policy_project_clear(state.clone(), vec![json!("missing")])
        .await
        .unwrap_err();
    assert_eq!(err.code, "not-found");
    let err = settings_mcp_policy_get(state, vec![json!("missing")])
        .await
        .unwrap_err();
    assert_eq!(err.code, "invalid-argument");
}

#[tokio::test]
async fn the_reply_lists_rows_with_the_projects_effective_switches_and_leaks_no_secret() {
    let (state, _) = make_state().await;
    add_project(&state, "p1").await;
    let agent = state.data_dir.join("agent");
    std::fs::create_dir_all(&agent).unwrap();
    std::fs::write(
        agent.join("mcp.json"),
        r#"{"mcpServers":{"alpha":{"command":"secret-cmd","env":{"TOKEN":"secret-env"},
            "headers":{"Authorization":"secret-header"}}}}"#,
    )
    .unwrap();
    settings_mcp_policy_project_set(
        state.clone(),
        vec![json!("p1"), json!("alpha"), json!("enabled"), json!(false)],
    )
    .await
    .unwrap();
    let counts = tool_counts::ToolCounts::default();
    counts.record_from_state(
        &json!({ "dumpTools": ["mcp__alpha__a", "mcp__alpha__b", "mcp__beta__c"] }),
    );

    let reply = build_reply(&state, Some("p1"), Some(&agent), &counts)
        .await
        .unwrap();
    let value = to_json(&reply);
    let text = value.to_string();

    assert!(
        !text.contains("secret-cmd")
            && !text.contains("secret-env")
            && !text.contains("secret-header")
    );
    assert_eq!(value["servers"][0]["name"], json!("alpha"));
    assert_eq!(value["servers"][0]["enabled"], json!(false));
    assert_eq!(value["servers"][0]["toolCount"], json!(2));
    assert_eq!(value["servers"][1]["fromNativeFiles"], json!(false));
    assert_eq!(value["projects"][0]["repositoryId"], json!("p1"));
    assert_eq!(
        value["projects"][0]["policy"]["alpha"],
        json!({ "enabled": false })
    );
    assert_eq!(value["global"], json!({}));
}

#[tokio::test]
async fn a_project_whose_repository_tracks_its_own_file_carries_the_reason() {
    let (state, _) = make_state().await;
    let repo = crate::git::test_support::init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(Repository {
            id: "p1".to_string(),
            path: repo.to_string_lossy().into_owned(),
            name: "p1".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .unwrap();
    let counts = tool_counts::ToolCounts::default();
    let before = build_reply(&state, Some("p1"), None, &counts)
        .await
        .unwrap();
    assert_eq!(before.unavailable_reason, None);

    std::fs::create_dir_all(repo.join(".omp")).unwrap();
    std::fs::write(repo.join(".omp").join("mcp.json"), "{}").unwrap();
    crate::git::test_support::run_git(&repo, &["add", "-f", ".omp/mcp.json"]).await;
    let after = build_reply(&state, Some("p1"), None, &counts)
        .await
        .unwrap();
    assert_eq!(
        to_json(&after)["unavailableReason"],
        json!(crate::mcp_policy::ownership::REPOSITORY_OWNS)
    );
    // The global default has no checkout to look at.
    let global = build_reply(&state, None, None, &counts).await.unwrap();
    assert_eq!(global.unavailable_reason, None);
}

#[tokio::test]
async fn a_long_server_name_and_a_201st_server_are_refused() {
    let (state, _) = make_state().await;
    let long = "x".repeat(MAX_SERVER_NAME + 1);
    let err = settings_mcp_policy_set(
        state.clone(),
        vec![json!(long), json!("enabled"), json!(false)],
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, "invalid-argument");

    for n in 0..MAX_SERVERS {
        settings_mcp_policy_set(
            state.clone(),
            vec![json!(format!("s{n}")), json!("enabled"), json!(false)],
        )
        .await
        .unwrap();
    }
    let err = settings_mcp_policy_set(
        state.clone(),
        vec![json!("one-too-many"), json!("enabled"), json!(false)],
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, "invalid-argument");
    assert_eq!(
        state.settings.lock().await.get().mcp_policy.servers.len(),
        MAX_SERVERS
    );
}
