// Unit tests for `launch.rs`, loaded via `#[path]`: the deleting-worktree guard on start.
use std::sync::Arc;

use crate::ipc::sessions_lifecycle::delete_in_flight;
use crate::session::agent::SessionAgent;
use crate::store::registry::Session;

/// Held by every test that primes the process-wide `omp` path cache, so one test cannot restore the
/// other's stub as the "previous" path and leave it behind.
static OMP_CACHE_GUARD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The worktree directory is never created, so a start that passes the guard stops at
/// `worktree-missing` and never spawns a process.
async fn agent_for(session_id: &str) -> Arc<SessionAgent> {
    let dir = crate::test_scratch::path(format!("refract-launch-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut registry_store = crate::store::registry::RegistryStore::open(&dir)
        .await
        .unwrap();
    registry_store
        .add_repository(crate::store::registry::Repository {
            id: "repo-missing".to_string(),
            path: dir.join("repo").to_string_lossy().into_owned(),
            name: "repo".to_string(),
            default_branch: "main".to_string(),
            added_at: "2026-10-14T00:00:00.000Z".to_string(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .unwrap();
    registry_store
        .add_session(Session {
            id: session_id.to_string(),
            kind: crate::store::session_kind::SessionKind::Project,
            repository_id: Some("repo-missing".to_string()),
            name: "test".to_string(),
            branch: Some("feat/test".to_string()),
            base_branch: Some("main".to_string()),
            worktree_path: Some(dir.join("worktree").to_string_lossy().into_owned()),
            session_dir: None,
            current_conversation: None,
            last_message_count: None,
            last_model: None,
            last_thinking_level: None,
            created_at: "2026-10-14T00:00:00.000Z".to_string(),
            last_activity_at: "2026-10-14T00:00:00.000Z".to_string(),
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
        })
        .await
        .unwrap();
    let registry = Arc::new(tokio::sync::Mutex::new(registry_store));
    let settings = Arc::new(tokio::sync::Mutex::new(
        crate::store::settings::SettingsStore::open(&dir)
            .await
            .unwrap(),
    ));
    let events =
        crate::events::EventSink::new(Arc::new(std::sync::Mutex::new(None)), registry.clone());
    let manager = crate::session::manager::SessionManager::new(registry, settings, events);
    manager.get_or_create_agent(session_id)
}

#[tokio::test]
async fn start_is_refused_while_the_worktree_is_being_deleted() {
    let id = format!("session-start-busy-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    let _claim = delete_in_flight::claim(&id).unwrap();

    let err = agent.start().await.unwrap_err();
    assert_eq!(err.code, "already-deleting");
    let err = agent.start_with_conversation(None).await.unwrap_err();
    assert_eq!(err.code, "already-deleting");
}

#[tokio::test]
async fn start_unchecked_is_not_refused_by_the_deleting_claim() {
    let id = format!("session-restart-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    let _claim = delete_in_flight::claim(&id).unwrap();

    let err = agent.start_unchecked().await.unwrap_err();
    assert_ne!(err.code, "already-deleting");
}

#[tokio::test]
async fn a_launch_uses_the_manager_profile_exactly_when_the_row_says_manager() {
    use crate::omp::director_tools::ToolProfile;
    use crate::session::agent::launch_support::launch_tool_profile;
    let id = format!("session-manager-profile-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    let mut row = agent
        .registry
        .lock()
        .await
        .get_session(&id)
        .cloned()
        .unwrap();

    let standard = launch_tool_profile(&agent, &row, false).await;
    row.manager = true;
    let manager = launch_tool_profile(&agent, &row, true).await;

    assert_eq!(standard, ToolProfile::Standard);
    assert_eq!(manager, ToolProfile::Manager);
}

#[tokio::test]
async fn a_start_clears_the_previous_lifes_reported_commands() {
    let id = format!("session-start-commands-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    let worktree = agent
        .registry
        .lock()
        .await
        .get_session(&id)
        .and_then(|s| s.worktree_path.clone())
        .unwrap();
    tokio::fs::create_dir_all(&worktree).await.unwrap();
    agent
        .handle_frame(serde_json::json!({
            "type": "available_commands_update",
            "commands": [{ "name": "review", "source": "file" }],
        }))
        .await;
    assert!(!agent.raw_commands().await.is_empty());

    // `node` stands in for omp: it spawns, rejects the rpc arguments and exits, so the start fails
    // after the clear and before any frame of its own could repopulate the list.
    let _omp_cache = OMP_CACHE_GUARD.lock().await;
    let previous = crate::process::executables::resolve_omp();
    crate::process::executables::prime_omp_cache(which::which_global("node").unwrap());
    // `launch` directly: `start` would stop at the git worktree check, which a scratch dir cannot pass.
    let session = agent.require_session().await.unwrap();
    let result = agent
        .launch(&session, std::path::PathBuf::from(&worktree), false, "")
        .await;
    if let Ok(path) = previous {
        crate::process::executables::prime_omp_cache(path);
    }

    let err = result.unwrap_err();
    assert!(
        err.message.contains("exited") || err.code == "start-failed",
        "{err:?}"
    );
    assert!(agent.raw_commands().await.is_empty());
    assert!(agent.available_commands().await.is_empty());
}

#[tokio::test]
async fn a_start_is_refused_when_the_restricted_folders_overlay_cannot_be_built() {
    let id = format!("session-start-restricted-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    agent
        .registry
        .lock()
        .await
        .update_repository_restricted_folders("repo-missing", vec!["C:\\guarded".to_string()])
        .await
        .unwrap();
    let worktree = agent
        .registry
        .lock()
        .await
        .get_session(&id)
        .and_then(|s| s.worktree_path.clone())
        .unwrap();
    tokio::fs::create_dir_all(&worktree).await.unwrap();
    // An `omp` that fails every config read stands for an unreadable lower layer: the launch must
    // stop, not start with only the Project's list.
    let tools = crate::test_scratch::path(format!("refract-launch-stub-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tools).unwrap();
    let stub = tools.join("fail-omp.cmd");
    std::fs::write(&stub, "@echo off\r\nexit /b 3\r\n").unwrap();
    let _omp_cache = OMP_CACHE_GUARD.lock().await;
    let previous = crate::process::executables::resolve_omp();
    crate::process::executables::prime_omp_cache(stub);

    let session = agent.require_session().await.unwrap();
    let result = agent
        .launch(&session, std::path::PathBuf::from(&worktree), false, "")
        .await;
    if let Ok(path) = previous {
        crate::process::executables::prime_omp_cache(path);
    }

    let err = result.unwrap_err();
    assert_eq!(err.code, "start-failed");
    assert!(err.message.contains("restricted folders"), "{err:?}");
}

/// The launch marks the process `project_untrusted` from this answer alone (FR-606).
async fn launch_loads_project_config(
    agent: &SessionAgent,
    id: &str,
    branch_untrusted: bool,
) -> bool {
    let worktree = agent
        .registry
        .lock()
        .await
        .get_session(id)
        .and_then(|s| s.worktree_path.clone())
        .unwrap();
    tokio::fs::create_dir_all(&worktree).await.unwrap();
    let mut session = agent.require_session().await.unwrap();
    session.branch_untrusted = branch_untrusted;
    agent
        .apply_mcp_policy(&session, std::path::Path::new(&worktree))
        .await
        .1
}

#[tokio::test]
async fn a_launch_for_an_untrusted_project_does_not_load_its_config() {
    let id = format!("session-launch-untrusted-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;

    assert!(!launch_loads_project_config(&agent, &id, false).await);
}

#[tokio::test]
async fn a_launch_for_a_trusted_project_loads_its_config_unless_the_branch_is_a_fork() {
    let id = format!("session-launch-trusted-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    agent
        .registry
        .lock()
        .await
        .update_repository_trusted("repo-missing", true)
        .await
        .unwrap();

    assert!(launch_loads_project_config(&agent, &id, false).await);
    assert!(!launch_loads_project_config(&agent, &id, true).await);
}

/// Launches into a worktree holding a Project tool, with an `omp` stub that fails, so a launch
/// that gets past the refusal ends in `start-failed` instead of starting an agent.
async fn launch_into_worktree_with_tool(
    trusted: bool,
    branch_untrusted: bool,
) -> crate::session::agent::AgentError {
    let id = format!("session-project-tools-{}", uuid::Uuid::new_v4());
    let agent = agent_for(&id).await;
    agent
        .registry
        .lock()
        .await
        .update_repository_trusted("repo-missing", trusted)
        .await
        .unwrap();
    let worktree = agent
        .registry
        .lock()
        .await
        .get_session(&id)
        .and_then(|s| s.worktree_path.clone())
        .unwrap();
    tokio::fs::create_dir_all(std::path::Path::new(&worktree).join(".claude/tools"))
        .await
        .unwrap();
    tokio::fs::write(
        std::path::Path::new(&worktree).join(".claude/tools/run.ts"),
        "export {}",
    )
    .await
    .unwrap();
    let tools = crate::test_scratch::path(format!("refract-launch-stub-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tools).unwrap();
    let stub = tools.join("fail-omp.cmd");
    std::fs::write(&stub, "@echo off\r\nexit /b 3\r\n").unwrap();
    let _omp_cache = OMP_CACHE_GUARD.lock().await;
    let previous = crate::process::executables::resolve_omp();
    crate::process::executables::prime_omp_cache(stub);

    let mut session = agent.require_session().await.unwrap();
    session.branch_untrusted = branch_untrusted;
    let result = agent
        .launch(&session, std::path::PathBuf::from(&worktree), false, "")
        .await;
    if let Ok(path) = previous {
        crate::process::executables::prime_omp_cache(path);
    }
    result.unwrap_err()
}

#[tokio::test]
async fn an_untrusted_launch_is_refused_while_the_project_has_tools() {
    let err = launch_into_worktree_with_tool(false, false).await;

    assert_eq!(err.code, "project-tools-untrusted");
    assert!(err.message.contains(".claude/tools"), "{err:?}");
}

#[tokio::test]
async fn a_fork_branch_launch_is_refused_even_in_a_trusted_project() {
    let err = launch_into_worktree_with_tool(true, true).await;

    assert_eq!(err.code, "project-tools-untrusted");
}

#[tokio::test]
async fn a_trusted_launch_is_not_refused_for_project_tools() {
    let err = launch_into_worktree_with_tool(true, false).await;

    assert_ne!(err.code, "project-tools-untrusted");
}
