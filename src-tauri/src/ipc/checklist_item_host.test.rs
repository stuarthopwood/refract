// `AppHost` against a real manager: a checklist send reaches a Session nobody opened since launch.

use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository, Session};
use crate::store::settings::SettingsStore;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state(label: &str) -> crate::ipc::AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-checklist-item-host-{label}-{}",
        uuid::Uuid::new_v4()
    ));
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
    registry
        .lock()
        .await
        .add_repository(Repository {
            id: "repo-1".to_string(),
            path: dir.join("repo").to_string_lossy().into_owned(),
            name: "repo".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .expect("add_repository");
    crate::ipc::AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

async fn add_session(state: &crate::ipc::AppState, id: &str, archived: bool) {
    add_session_with(state, id, archived, None).await;
}

fn session_row(
    state: &crate::ipc::AppState,
    id: &str,
    archived: bool,
    current_conversation: Option<String>,
) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some("repo-1".to_string()),
        name: "never opened".to_string(),
        branch: Some(format!("feat/{id}")),
        base_branch: Some("main".to_string()),
        worktree_path: Some(
            state
                .data_dir
                .join(format!("worktree-{id}"))
                .to_string_lossy()
                .into_owned(),
        ),
        session_dir: None,
        current_conversation,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-01-01T00:00:00.000Z".to_string(),
        last_activity_at: "2026-01-01T00:00:00.000Z".to_string(),
        archived_at: archived.then(|| "2026-01-02T00:00:00.000Z".to_string()),
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager: false,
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

async fn add_session_with(
    state: &crate::ipc::AppState,
    id: &str,
    archived: bool,
    current_conversation: Option<String>,
) {
    let row = session_row(state, id, archived, current_conversation);
    state
        .registry
        .lock()
        .await
        .add_session(row)
        .await
        .expect("add_session");
}

/// A Session whose worktree git has registered, so the check that reads it from disk finds it.
async fn add_session_on_registered_worktree(state: &crate::ipc::AppState, id: &str) {
    let repo = crate::git::test_support::init_repo().await;
    let added = crate::git::worktrees::add_worktree_with_generated_name(
        &repo,
        "main",
        crate::git::repo_trust::RepoTrust::Trusted,
    )
    .await
    .expect("create worktree");
    let mut row = session_row(state, id, false, None);
    row.repository_id = Some("repo-registered".to_string());
    row.worktree_path = Some(added.worktree_path.to_string_lossy().into_owned());
    let mut registry = state.registry.lock().await;
    registry
        .add_repository(Repository {
            id: "repo-registered".to_string(),
            path: repo.to_string_lossy().into_owned(),
            name: "registered".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-01-01T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .expect("add_repository");
    registry.add_session(row).await.expect("add_session");
}

#[tokio::test]
async fn a_session_never_opened_since_launch_gets_an_agent_entry() {
    let state = make_state("never-opened").await;
    add_session_on_registered_worktree(&state, "s-never").await;
    let host = AppHost { state: &state };
    assert!(state.session_manager.get_agent("s-never").is_none());

    assert!(host.has_agent("s-never").await);

    assert!(state.session_manager.get_agent("s-never").is_some());
}

#[tokio::test]
async fn a_session_whose_worktree_is_gone_is_refused_and_left_labelled() {
    let state = make_state("worktree-gone").await;
    add_session(&state, "s-gone", false).await;
    let host = AppHost { state: &state };

    assert!(!host.has_agent("s-gone").await);

    // The entry a passive open would leave: stopped, and labelled so a second send is refused too.
    let agent = state
        .session_manager
        .get_agent("s-gone")
        .expect("the refusal leaves the stopped entry");
    assert_eq!(agent.runtime_view().await["stopReason"], "worktree-missing");
    assert!(!host.has_agent("s-gone").await);
}

#[tokio::test]
async fn a_session_being_deleted_is_refused_and_gets_no_agent_entry() {
    let state = make_state("deleting").await;
    add_session_on_registered_worktree(&state, "s-deleting").await;
    let host = AppHost { state: &state };
    let _claim = crate::ipc::sessions_lifecycle::delete_in_flight::claim("s-deleting")
        .expect("claim the removal");

    assert!(!host.has_agent("s-deleting").await);

    assert!(state.session_manager.get_agent("s-deleting").is_none());
}

#[tokio::test]
async fn an_unknown_or_archived_session_gets_no_agent_entry() {
    let state = make_state("unknown-archived").await;
    add_session(&state, "s-archived", true).await;
    let host = AppHost { state: &state };

    assert!(!host.has_agent("s-missing").await);
    assert!(!host.has_agent("s-archived").await);

    assert!(state.session_manager.get_agent("s-missing").is_none());
    assert!(state.session_manager.get_agent("s-archived").is_none());
}

#[tokio::test]
async fn a_never_opened_crashed_session_gets_no_agent_entry() {
    let state = make_state("never-opened-crashed").await;
    // The last turn ended on a tool call with no result: the agent died mid-tool.
    let transcript = state.data_dir.join("crashed.jsonl");
    let call = serde_json::json!({ "type": "message", "message": { "role": "assistant", "content": [{ "type": "toolCall", "id": "c1", "name": "bash", "arguments": {} }] } });
    std::fs::write(&transcript, format!("{call}\n")).expect("write transcript");
    add_session_with(
        &state,
        "s-crashed",
        false,
        Some(transcript.to_string_lossy().into_owned()),
    )
    .await;
    let host = AppHost { state: &state };

    assert!(!host.has_agent("s-crashed").await);

    assert!(state.session_manager.get_agent("s-crashed").is_none());
}
