// Unit tests for `ipc::personal_agent`, loaded via `#[path]`.
use super::*;
use crate::events::EventSink;
use crate::ipc::sessions_lifecycle::sessions_rename;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use serde_json::json;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state() -> AppState {
    let dir = crate::test_scratch::path(format!("refract-personal-name-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = Arc::new(AsyncMutex::new(RegistryStore::open(&dir).await.unwrap()));
    let settings = Arc::new(AsyncMutex::new(SettingsStore::open(&dir).await.unwrap()));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

async fn personal_id(state: &AppState) -> String {
    let session = sessions_open_personal_agent(state.clone(), vec![])
        .await
        .unwrap();
    session["id"].as_str().unwrap().to_string()
}

async fn stored_name(state: &AppState, id: &str) -> String {
    let registry = state.registry.lock().await;
    registry.get_session(id).unwrap().name.clone()
}

#[test]
fn the_contract_fixtures_hold() {
    let long = "a".repeat(40);
    let too_long = "a".repeat(41);
    let cases: Vec<(&str, Result<&str, PersonalAgentNameError>)> = vec![
        ("Skippy", Ok("Skippy")),
        (" Skippy ", Ok("Skippy")),
        ("", Err(PersonalAgentNameError::Empty)),
        (" ", Err(PersonalAgentNameError::Empty)),
        (long.as_str(), Ok(long.as_str())),
        (too_long.as_str(), Err(PersonalAgentNameError::TooLong)),
        ("Sk\nippy", Err(PersonalAgentNameError::ControlCharacter)),
        (
            "Sk\u{200B}ippy",
            Err(PersonalAgentNameError::ControlCharacter),
        ),
        (
            "Sk\u{202E}ippy",
            Err(PersonalAgentNameError::ControlCharacter),
        ),
        (
            "Sk\u{FEFF}ippy",
            Err(PersonalAgentNameError::ControlCharacter),
        ),
        (
            "Sk\u{E0041}ippy",
            Err(PersonalAgentNameError::ControlCharacter),
        ),
        ("Sk\"<&>ippy", Ok("Sk\"<&>ippy")),
    ];
    for (input, expected) in cases {
        assert_eq!(
            validate_personal_agent_name(input),
            expected.map(String::from),
            "input {input:?}"
        );
    }
}

#[test]
fn length_counts_code_points_not_bytes() {
    assert!(validate_personal_agent_name(&"é".repeat(40)).is_ok());
    assert_eq!(
        validate_personal_agent_name(&"é".repeat(41)),
        Err(PersonalAgentNameError::TooLong)
    );
}

#[test]
fn error_codes_match_the_shared_contract() {
    assert_eq!(PersonalAgentNameError::Empty.code(), "empty");
    assert_eq!(PersonalAgentNameError::TooLong.code(), "too_long");
    assert_eq!(
        PersonalAgentNameError::ControlCharacter.code(),
        "control_character"
    );
}

#[tokio::test]
async fn a_personal_rename_stores_the_trimmed_name() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    sessions_rename(state.clone(), vec![json!(id), json!("  Skippy ")])
        .await
        .unwrap();
    assert_eq!(stored_name(&state, &id).await, "Skippy");
}

#[tokio::test]
async fn a_blank_personal_rename_is_refused_and_the_stored_name_is_unchanged() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    let err = sessions_rename(state.clone(), vec![json!(id), json!("   ")])
        .await
        .expect_err("blank must be refused");
    assert_eq!(err.code, "empty");
    assert_eq!(stored_name(&state, &id).await, PERSONAL_AGENT_NAME);
}

#[tokio::test]
async fn a_project_rename_is_not_validated() {
    let state = make_state().await;
    let mut session = new_personal_session("2026-01-01T00:00:00Z".to_string());
    session.kind = SessionKind::Project;
    session.id = "project-1".to_string();
    session.repository_id = Some("repo-1".to_string());
    session.branch = Some("feat/x".to_string());
    session.base_branch = Some("main".to_string());
    session.worktree_path = Some("C:/scratch/2510-wt".to_string());
    state
        .registry
        .lock()
        .await
        .add_repository(crate::store::registry::Repository {
            id: "repo-1".to_string(),
            path: "C:/scratch/2510-repo".to_string(),
            name: "Repo".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-01-01T00:00:00Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .unwrap();
    state
        .registry
        .lock()
        .await
        .add_session(session)
        .await
        .unwrap();
    let long = "p".repeat(41);
    sessions_rename(state.clone(), vec![json!("project-1"), json!(long.clone())])
        .await
        .unwrap();
    assert_eq!(stored_name(&state, "project-1").await, long);
}

#[tokio::test]
async fn every_invalid_personal_rename_is_refused_and_the_stored_name_is_unchanged() {
    let state = make_state().await;
    let id = personal_id(&state).await;
    let cases = [
        ("", "empty"),
        ("   ", "empty"),
        ("\t\n", "empty"),
        ("a".repeat(41).leak() as &str, "too_long"),
        ("Sk\nippy", "control_character"),
        ("Sk\u{0007}ippy", "control_character"),
        ("Sk\u{200B}ippy", "control_character"),
        ("Sk\u{202E}ippy", "control_character"),
    ];
    for (input, code) in cases {
        let err = sessions_rename(state.clone(), vec![json!(id), json!(input)])
            .await
            .expect_err("invalid name must be refused");
        assert_eq!(err.code, code, "input {input:?}");
        assert_eq!(
            stored_name(&state, &id).await,
            PERSONAL_AGENT_NAME,
            "input {input:?}"
        );
    }
}
