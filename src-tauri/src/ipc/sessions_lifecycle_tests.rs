// Test module for `sessions_lifecycle.rs`, split out for the 600-line cap and included via
// `#[path]`. Scratch dirs are left in the OS temp folder.

use super::*;
use crate::events::EventSink;
use crate::git::test_support::init_repo;
use crate::session::{SessionManager, SessionStatus};
use crate::store::registry::{RegistryStore, Repository, SessionPatch};
use crate::store::settings::SettingsStore;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

// Handler tests against a temp registry and a real repo (`make_state` pattern).

pub(super) fn temp_registry_dir(label: &str) -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!(
        "refract-sessions-lifecycle-registry-test-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp registry dir");
    dir
}

pub(super) async fn make_state(dir: &std::path::Path) -> AppState {
    let registry = RegistryStore::open(dir).await.expect("open registry");
    let settings = SettingsStore::open(dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir.to_path_buf(),
        voice: crate::voice::test_support::inert(),
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

pub(super) fn make_repository(id: &str, path: &str) -> Repository {
    Repository {
        id: id.to_string(),
        path: path.to_string(),
        name: "repo".to_string(),
        default_branch: "main".to_string(),
        added_at: "2026-01-01T00:00:00.000Z".to_string(),
        color: None,
        mcp_policy: None,
        restricted_folders: Vec::new(),
        trusted: false,
    }
}

pub(super) fn make_session(
    id: &str,
    repository_id: &str,
    worktree_path: &str,
    branch: &str,
) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some(repository_id.to_string()),
        name: "test session".to_string(),
        branch: Some(branch.to_string()),
        base_branch: Some("main".to_string()),
        worktree_path: Some(worktree_path.to_string()),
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
async fn sessions_archive_on_a_session_with_no_live_agent_sets_archived_at() {
    let dir = temp_registry_dir("archive-sets-archived-at");
    let state = make_state(&dir).await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let session = make_session(
        "session-archive",
        "repo-1",
        "C:/nowhere/worktree",
        "feature",
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    let args = vec![Value::String(session.id.clone())];
    sessions_archive(state.clone(), args)
        .await
        .expect("archive must succeed");

    let archived_at = state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .expect("session must still exist")
        .archived_at
        .clone();
    assert!(archived_at.is_some());
}

#[tokio::test]
async fn sessions_archive_on_an_unknown_id_returns_not_found() {
    let dir = temp_registry_dir("archive-not-found");
    let state = make_state(&dir).await;
    let args = vec![Value::String("missing-id".to_string())];
    let err = sessions_archive(state, args)
        .await
        .expect_err("unknown id must error");
    assert_eq!(err.code, "not-found");
}

#[tokio::test]
async fn sessions_restore_clears_archived_at_back_to_none() {
    let dir = temp_registry_dir("restore-clears");
    let state = make_state(&dir).await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let mut session = make_session(
        "session-restore",
        "repo-1",
        "C:/nowhere/worktree",
        "feature",
    );
    session.archived_at = Some("2026-01-01T00:00:00.000Z".to_string());
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    let args = vec![Value::String(session.id.clone())];
    sessions_restore(state.clone(), args)
        .await
        .expect("restore must succeed");

    let archived_at = state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .expect("session must still exist")
        .archived_at
        .clone();
    assert_eq!(archived_at, None);
}

#[tokio::test]
async fn should_clear_archived_by_when_a_cleanup_archived_session_is_restored() {
    let dir = temp_registry_dir("restore-clears-archived-by");
    let state = make_state(&dir).await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let mut session = make_session(
        "session-cleanup",
        "repo-1",
        "C:/nowhere/worktree",
        "feature",
    );
    session.archived_at = Some("2026-01-01T00:00:00.000Z".to_string());
    session.archived_by = Some(crate::store::registry::ARCHIVED_BY_CLEANUP.to_string());
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    sessions_restore(state.clone(), vec![Value::String(session.id.clone())])
        .await
        .expect("restore must succeed");

    let registry = state.registry.lock().await;
    let restored = registry.get_session(&session.id).expect("session exists");
    assert_eq!(restored.archived_at, None);
    assert_eq!(restored.archived_by, None);
}

#[tokio::test]
async fn sessions_restore_into_a_full_parent_is_child_limit_until_a_slot_frees() {
    let dir = temp_registry_dir("restore-child-limit");
    let state = make_state(&dir).await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let mut rows = vec![make_session("parent", "repo-1", "C:/nowhere/p", "p")];
    for n in 0..5 {
        let mut kid = make_session(
            &format!("kid-{n}"),
            "repo-1",
            &format!("C:/nowhere/k{n}"),
            &format!("k{n}"),
        );
        kid.parent_session_id = Some("parent".to_string());
        rows.push(kid);
    }
    rows[5].archived_at = Some("2026-01-01T00:00:00.000Z".to_string());
    for row in rows {
        state
            .registry
            .lock()
            .await
            .add_session(row)
            .await
            .expect("add_session");
    }

    let err = sessions_restore(state.clone(), vec![Value::String("kid-4".to_string())])
        .await
        .expect_err("a fifth live child must be refused");
    assert_eq!(err.code, "child-limit");
    assert!(state
        .registry
        .lock()
        .await
        .get_session("kid-4")
        .unwrap()
        .archived_at
        .is_some());

    state
        .registry
        .lock()
        .await
        .update_session(
            "kid-0",
            SessionPatch {
                archived_at: Some(Some("2026-01-02T00:00:00.000Z".to_string())),
                ..Default::default()
            },
        )
        .await
        .expect("archive kid-0");
    sessions_restore(state.clone(), vec![Value::String("kid-4".to_string())])
        .await
        .expect("a free slot allows the restore");
}

#[tokio::test]
async fn sessions_recreate_worktree_returns_branch_missing_for_a_deleted_branch() {
    let dir = temp_registry_dir("recreate-branch-missing");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let worktree_path =
        crate::git::worktrees::worktrees_root(&repo).join("vanished-branch-session");
    let session = make_session(
        "session-recreate",
        "repo-1",
        &worktree_path.to_string_lossy(),
        "branch-that-does-not-exist",
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    let args = vec![Value::String(session.id.clone())];
    let err = sessions_recreate_worktree(state, args)
        .await
        .expect_err("a missing branch must return the custom branch-missing error");
    assert_eq!(err.code, "branch-missing");
    assert!(
        tokio::fs::metadata(&worktree_path).await.is_err(),
        "the worktree folder must never be touched when the branch is gone"
    );
}

/// `sessions_delete` returns once its checks pass and the removal runs on in the background. A
/// refused removal leaves the row marked (#657), so this waits on the running removal only.
/// The removal is a few dozen sequential git starts (about 0.27 s each on this Windows box, 0.07 s
/// of it git itself); a full parallel `cargo test` shares that start rate between every delete test,
/// so 30 s was too short. The wait returns the moment the removal ends; the bound only fails a hang.
pub(super) async fn wait_until_settled(id: &str) {
    tokio::time::timeout(std::time::Duration::from_secs(300), async {
        while delete_in_flight::refuse_if_in_flight(id).is_err() {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the background removal must settle");
}

/// Proves the no-op-shutdown path (`shutdown()` before `remove_session_worktree`): a never-started
/// agent is `Stopped` before and after, and delete still succeeds. No fake omp process exists to
/// test a RUNNING agent.
#[tokio::test]
async fn sessions_delete_on_a_never_started_session_succeeds_with_a_harmless_no_op_shutdown() {
    let dir = temp_registry_dir("delete-noop-shutdown");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let session = make_session(
        "session-delete",
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    let agent = state.session_manager.get_or_create_agent(&session.id);
    assert_eq!(agent.status().await, SessionStatus::Stopped);

    let args = super::shown_counts::confirmed_delete_args(&state, &session.id).await;
    sessions_delete(state.clone(), args)
        .await
        .expect("delete must succeed");
    wait_until_settled(&session.id).await;

    assert_eq!(agent.status().await, SessionStatus::Stopped);
    assert!(tokio::fs::metadata(&added.worktree_path).await.is_err());
    assert!(state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .is_none());
}

/// Known gap: no queryable in-flight resume marker exists for archive/delete to refuse on; add a
/// test once `sessions.resume` (#786) lands one.
#[ignore = "no in-flight start/resume marker exists in this crate yet (lane R3/#786); add this test once sessions.resume lands"]
#[tokio::test]
async fn sessions_archive_refuses_a_session_that_is_mid_start_or_mid_resume() {
    unimplemented!("blocked on lane R3/#786's sessions.resume in-flight marker")
}

/// The reclaim hook fires exactly on the success path of `sessions.archive` and `sessions.delete`
/// (#657/#658). A thread-local counter keeps exact counts parallel-test-safe.
#[tokio::test]
async fn sessions_archive_fires_the_worktree_released_hook_on_success() {
    let dir = temp_registry_dir("archive-fires-hook");
    let state = make_state(&dir).await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let session = make_session(
        "session-hook-archive",
        "repo-1",
        "C:/nowhere/worktree",
        "feature",
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    let before = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    let args = vec![Value::String(session.id.clone())];
    sessions_archive(state, args)
        .await
        .expect("archive must succeed");
    let after = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    assert_eq!(
        after,
        before + 1,
        "a successful archive must fire the reclaim hook exactly once"
    );
}

#[tokio::test]
async fn sessions_archive_on_an_unknown_id_never_fires_the_hook() {
    let dir = temp_registry_dir("archive-not-found-no-hook");
    let state = make_state(&dir).await;
    let before = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    let args = vec![Value::String("missing-id".to_string())];
    let _ = sessions_archive(state, args).await;
    let after = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    assert_eq!(
        after, before,
        "a refused archive must never fire the reclaim hook"
    );
}

#[tokio::test]
async fn sessions_delete_fires_the_worktree_released_hook_on_success() {
    let dir = temp_registry_dir("delete-fires-hook");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let session = make_session(
        "session-hook-delete",
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");

    let before = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    let args = super::shown_counts::confirmed_delete_args(&state, &session.id).await;
    sessions_delete(state, args)
        .await
        .expect("delete must succeed");
    wait_until_settled(&session.id).await;
    let after = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    assert_eq!(
        after,
        before + 1,
        "a successful delete must fire the reclaim hook exactly once"
    );
}

#[tokio::test]
async fn sessions_delete_on_an_unknown_id_never_fires_the_hook() {
    let dir = temp_registry_dir("delete-not-found-no-hook");
    let state = make_state(&dir).await;
    let before = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    let args = vec![
        Value::String("missing-id".to_string()),
        serde_json::json!({ "confirmed": true }),
    ];
    let _ = sessions_delete(state, args).await;
    wait_until_settled("missing-id").await;
    let after = WORKTREE_RELEASED_HOOK_CALLS.with(|c| c.get());
    assert_eq!(
        after, before,
        "a refused delete must never fire the reclaim hook"
    );
}

/// The group count in the aggregate `agents:update` is built from, i.e. what the panel would show.
async fn agent_groups(state: &AppState) -> usize {
    state
        .session_manager
        .agents_snapshot()
        .await
        .as_array()
        .expect("groups array")
        .len()
}

#[tokio::test]
async fn sessions_archive_drops_the_sessions_group_from_the_agents_aggregate() {
    let dir = temp_registry_dir("archive-drops-agents-group");
    let state = make_state(&dir).await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", "C:/nowhere/repo"))
        .await
        .expect("add_repository");
    let session = make_session("session-agents-archive", "repo-1", "C:/nowhere/wt", "f");
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");
    state.session_manager.seed_agents_group(&session.id).await;
    assert_eq!(agent_groups(&state).await, 1);

    sessions_archive(state.clone(), vec![Value::String(session.id.clone())])
        .await
        .expect("archive must succeed");

    assert_eq!(agent_groups(&state).await, 0);
}

#[tokio::test]
async fn sessions_delete_drops_the_sessions_group_from_the_agents_aggregate() {
    let dir = temp_registry_dir("delete-drops-agents-group");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let session = make_session(
        "session-agents-delete",
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");
    state.session_manager.seed_agents_group(&session.id).await;
    assert_eq!(agent_groups(&state).await, 1);

    let args = super::shown_counts::confirmed_delete_args(&state, &session.id).await;
    sessions_delete(state.clone(), args)
        .await
        .expect("delete must succeed");
    wait_until_settled(&session.id).await;

    assert_eq!(agent_groups(&state).await, 0);
}
