use std::sync::{Arc, Mutex as StdMutex};

use tokio::sync::Mutex as AsyncMutex;

use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::{DeletePending, DeleteResidue, RegistryStore, Repository, Session};
use crate::store::settings::SettingsStore;

async fn make_state() -> AppState {
    let dir = crate::test_scratch::path(format!("refract-delete-residue-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create dir");
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("open registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: slot,
        session_manager,
    }
}

fn session(id: &str) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some("repo-1".to_string()),
        name: id.to_string(),
        branch: Some(format!("branch-{id}")),
        base_branch: Some("main".to_string()),
        worktree_path: Some(format!("C:/nowhere/{id}")),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-01-01T00:00:00.000Z".to_string(),
        last_activity_at: "2026-01-01T00:00:00.000Z".to_string(),
        archived_at: None,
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

#[tokio::test]
async fn should_list_only_the_marked_rows_that_have_residue() {
    let state = make_state().await;
    {
        let mut registry = state.registry.lock().await;
        registry
            .add_repository(Repository {
                id: "repo-1".to_string(),
                path: "C:/nowhere/repo".to_string(),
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
        for id in ["live", "in-progress", "stuck"] {
            registry
                .add_session(session(id))
                .await
                .expect("add_session");
        }
        for id in ["in-progress", "stuck"] {
            registry
                .mark_delete_pending(
                    id,
                    DeletePending::new("2026-01-01T00:00:00.000Z".into(), 0, 0),
                )
                .await
                .expect("mark");
        }
        registry
            .record_delete_residue("stuck", vec![DeleteResidue::NeedsConfirm])
            .await
            .expect("record");
    }

    let rows = sessions_delete_residue(state, Vec::new())
        .await
        .expect("rows");

    assert_eq!(
        rows,
        serde_json::json!([{ "id": "stuck", "residue": ["needs-confirm"] }])
    );
}
