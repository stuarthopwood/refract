// Shared fixtures for the avatar IPC and tap tests: an `AppState` over a scratch dir, with one
// Personal Agent and, on request, one Project Session.

use std::sync::{Arc, Mutex as StdMutex};

use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use crate::events::EventSink;
use crate::ipc::personal_agent::sessions_open_personal_agent;
use crate::ipc::AppState;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository, Session};
use crate::store::settings::SettingsStore;

pub(crate) async fn make_state() -> AppState {
    let dir = crate::test_scratch::path(format!("refract-avatar-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("open registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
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

pub(crate) async fn personal_id(state: &AppState) -> String {
    let session = sessions_open_personal_agent(state.clone(), vec![])
        .await
        .expect("open the Personal Agent");
    session["id"].as_str().expect("session id").to_owned()
}

/// Adds a Project Session, built from the Personal one's JSON shape, and returns its id.
pub(crate) async fn project_id(state: &AppState, personal: &str) -> String {
    let mut registry = state.registry.lock().await;
    registry
        .add_repository(Repository {
            id: "repo-1".into(),
            path: state.data_dir.to_string_lossy().into_owned(),
            name: "repo".into(),
            default_branch: "main".into(),
            added_at: "2026-01-01T00:00:00.000Z".into(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .expect("add repository");
    let mut value = serde_json::to_value(registry.get_session(personal).expect("personal"))
        .expect("session serialises");
    value["id"] = json!("project-session");
    value["kind"] = json!("project");
    value["repositoryId"] = json!("repo-1");
    value["branch"] = json!("feature");
    value["baseBranch"] = json!("main");
    value["worktreePath"] = json!(state.data_dir.join("wt").to_string_lossy());
    let session: Session = serde_json::from_value(value).expect("a Project Session");
    registry
        .add_session(session)
        .await
        .expect("add Project Session");
    "project-session".into()
}
