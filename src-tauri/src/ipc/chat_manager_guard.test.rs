// `chat.send` and `chat.sendNow` refuse a Manager (FR-712, FR-718): the developer may only ask it side
// questions. The refusal comes before any agent exists, so nothing can have been sent.

use std::sync::{Arc, Mutex as StdMutex};

use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use super::{chat_send, chat_send_now, refuse_manager_session};
use crate::events::EventSink;
use crate::ipc::AppState;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository, Session};
use crate::store::settings::SettingsStore;

fn session_row(id: &str, manager: bool) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: "test".to_string(),
        branch: Some(format!("feat/{id}")),
        base_branch: Some("main".to_string()),
        worktree_path: Some(format!("C:/nowhere/{id}")),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-11-11T00:00:00.000Z".to_string(),
        last_activity_at: "2026-11-11T00:00:00.000Z".to_string(),
        archived_at: None,
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager,
        persona: None,
        paused_held: None,
        current_turn_subagents: None,
        stopped_on_request_conversation: None,
        stopped_on_request_at_size: None,
        pinned_model: false,
        origin_issue: None,
        parent_session_id: None,
    }
}

/// A registry holding one Manager and one ordinary Session; no agent exists for either.
async fn state_with_manager_and_ordinary() -> (AppState, String, String) {
    let dir = crate::test_scratch::path(format!("chat-manager-guard-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let manager_id = format!("session-manager-{}", uuid::Uuid::new_v4());
    let ordinary_id = format!("session-ordinary-{}", uuid::Uuid::new_v4());

    let mut registry_store = RegistryStore::open(&dir).await.unwrap();
    registry_store
        .add_repository(Repository {
            id: "repo".to_string(),
            path: dir.join("repo").to_string_lossy().into_owned(),
            name: "repo".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-11-11T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .unwrap();
    registry_store
        .add_session(session_row(&manager_id, true))
        .await
        .unwrap();
    registry_store
        .add_session(session_row(&ordinary_id, false))
        .await
        .unwrap();
    let registry = Arc::new(AsyncMutex::new(registry_store));
    let settings = Arc::new(AsyncMutex::new(SettingsStore::open(&dir).await.unwrap()));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    let state = AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: slot,
        session_manager,
    };
    (state, manager_id, ordinary_id)
}

#[tokio::test]
async fn a_prompt_to_a_manager_is_refused_before_any_agent_exists() {
    let (state, manager_id, _) = state_with_manager_and_ordinary().await;

    let err = chat_send(state.clone(), vec![json!(manager_id), json!("do it")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "manager-side-questions-only");
    assert!(err.message.contains("side questions"), "{}", err.message);
    assert!(err.message.contains("Tell the Director"), "{}", err.message);
    assert!(
        state.session_manager.get_agent(&manager_id).is_none(),
        "nothing was started or sent"
    );
}

#[tokio::test]
async fn a_steer_to_a_manager_is_refused_before_any_agent_exists() {
    let (state, manager_id, _) = state_with_manager_and_ordinary().await;

    let err = chat_send_now(state.clone(), vec![json!(manager_id), json!("do it")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "manager-side-questions-only");
    assert!(state.session_manager.get_agent(&manager_id).is_none());
}

#[tokio::test]
async fn a_slash_command_cannot_reach_a_manager_either() {
    let (state, manager_id, _) = state_with_manager_and_ordinary().await;

    let err = chat_send(state.clone(), vec![json!(manager_id), json!("/new hi")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "manager-side-questions-only");
    assert!(state.session_manager.get_agent(&manager_id).is_none());
}

#[tokio::test]
async fn an_ordinary_session_passes_the_guard_and_an_unknown_one_is_not_found() {
    let (state, _, ordinary_id) = state_with_manager_and_ordinary().await;

    assert!(refuse_manager_session(&state, &ordinary_id).await.is_ok());
    let err = refuse_manager_session(&state, "no-such-session")
        .await
        .unwrap_err();
    assert_eq!(err.code, "not-found");
}
