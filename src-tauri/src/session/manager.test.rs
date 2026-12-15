use super::*;
use crate::git::repo_trust::RepoTrust;
use crate::git::test_support::init_repo;
use crate::git::worktrees::add_worktree_with_generated_name;
use crate::store::registry::{RegistryStore, Session};
use crate::store::settings::SettingsStore;
use tokio::sync::Mutex as AsyncMutex;

fn temp_dir(label: &str) -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!(
        "refract-session-manager-test-{label}-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn make_session(
    id: &str,
    repository_id: &str,
    worktree_path: &std::path::Path,
    branch: &str,
) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some(repository_id.to_string()),
        name: "Test Session".to_string(),
        branch: Some(branch.to_string()),
        base_branch: Some("main".to_string()),
        worktree_path: Some(worktree_path.to_string_lossy().to_string()),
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

/// Checks that batched worktree validity still reports the right `stopReason` per Session.
/// Covers healthy, broken `.git`, and missing folder, all sharing one repository.
#[tokio::test]
async fn summaries_reports_the_right_stop_reason_for_every_session_sharing_one_repository() {
    let repo = init_repo().await;
    let healthy = add_worktree_with_generated_name(&repo, "main", RepoTrust::Trusted)
        .await
        .expect("create healthy worktree");
    let hand_emptied = add_worktree_with_generated_name(&repo, "main", RepoTrust::Trusted)
        .await
        .expect("create hand-emptied worktree");
    tokio::fs::remove_file(hand_emptied.worktree_path.join(".git"))
        .await
        .expect("remove .git pointer");
    let removed_worktree_path = repo.with_file_name("removed-worktree-does-not-exist");

    let dir = temp_dir("batched-validity");
    let mut registry_store = RegistryStore::open(&dir).await.expect("open registry");
    let repository = Repository {
        id: "repo-1".to_string(),
        path: repo.to_string_lossy().to_string(),
        name: "pinion".to_string(),
        default_branch: "main".to_string(),
        added_at: "2026-01-01T00:00:00.000Z".to_string(),
        color: None,
        mcp_policy: None,
        restricted_folders: Vec::new(),
        trusted: false,
    };
    registry_store
        .add_repository(repository)
        .await
        .expect("add repository");
    registry_store
        .add_session(make_session(
            "healthy",
            "repo-1",
            &healthy.worktree_path,
            "healthy-branch",
        ))
        .await
        .expect("add healthy session");
    registry_store
        .add_session(make_session(
            "hand-emptied",
            "repo-1",
            &hand_emptied.worktree_path,
            "hand-emptied-branch",
        ))
        .await
        .expect("add hand-emptied session");
    registry_store
        .add_session(make_session(
            "removed",
            "repo-1",
            &removed_worktree_path,
            "removed-branch",
        ))
        .await
        .expect("add removed session");

    let registry = Arc::new(AsyncMutex::new(registry_store));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot, registry.clone());
    let manager = SessionManager::new(registry, settings, events);

    let summaries = manager.summaries().await;
    let find = |id: &str| {
        summaries
            .iter()
            .find(|s| s["id"] == id)
            .unwrap_or_else(|| panic!("summary for {id} missing"))
    };
    assert_eq!(find("healthy")["stopReason"], "not-started");
    assert_eq!(find("hand-emptied")["stopReason"], "worktree-missing");
    assert_eq!(find("removed")["stopReason"], "worktree-missing");
}

#[tokio::test]
async fn a_session_with_no_agent_reports_its_stored_mode_and_whether_it_roots_a_director_tree() {
    use crate::session::subagents::test_support::agent_fixture;
    use crate::session::working_mode::{
        keep_modes_in_scratch_for_test, persist_mode_for_test, WorkingMode,
    };
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    let template = fx.manager.registry.lock().await.snapshot().sessions[0].clone();
    for id in ["cold-director", "cold-plan"] {
        let mut row = template.clone();
        row.id = id.to_string();
        row.worktree_path = Some(format!("{}-{id}", row.worktree_path.as_deref().unwrap()));
        row.branch = Some(id.to_string());
        fx.manager
            .registry
            .lock()
            .await
            .add_session(row)
            .await
            .unwrap();
    }
    persist_mode_for_test("cold-director", WorkingMode::Director).await;
    persist_mode_for_test("cold-plan", WorkingMode::Plan).await;

    let summaries = fx.manager.summaries().await;
    let find = |id: &str| summaries.iter().find(|s| s["id"] == id).unwrap();

    assert_eq!(find("cold-director")["workingMode"], "director");
    assert_eq!(find("cold-director")["directorTree"], true);
    assert_eq!(find("cold-plan")["workingMode"], "plan");
    assert_eq!(find("cold-plan")["directorTree"], false);
}

#[tokio::test]
async fn checklist_store_lives_under_the_registry_dir() {
    let dir = temp_dir("checklist-dir");
    let registry = Arc::new(AsyncMutex::new(RegistryStore::open(&dir).await.unwrap()));
    let settings = Arc::new(AsyncMutex::new(SettingsStore::open(&dir).await.unwrap()));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot, registry.clone());
    let manager = SessionManager::new(registry, settings, events);
    let file = manager.checklists().session_file("s1").unwrap();
    assert_eq!(file, dir.join("checklists").join("s1.json"));
}

#[tokio::test]
async fn removing_a_personal_agent_stops_tracking_its_character() {
    use crate::avatar::test_support::{make_state, personal_id};

    let state = make_state().await;
    let personal = personal_id(&state).await;
    let manager = &state.session_manager;
    // Held so the status watch stays open: only `remove_agent` can untrack it before the assertion.
    let _agent = manager.get_or_create_agent(&personal);
    // A contended registry defers the track to a task, so wait for it instead of assuming it ran.
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        while !manager.avatar().is_tracked(&personal) {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("the character is tracked once the agent exists");

    manager.remove_agent(&personal);

    assert!(!manager.avatar().is_tracked(&personal));
}

#[tokio::test]
async fn a_removed_personal_agent_is_not_tracked_again_by_a_late_track() {
    use crate::avatar::test_support::{make_state, personal_id};

    let state = make_state().await;
    let personal = personal_id(&state).await;
    let manager = &state.session_manager;
    let _agent = manager.get_or_create_agent(&personal);
    manager.remove_agent(&personal);

    assert!(!manager.track_avatar_if_live(&personal));
    assert!(!manager.avatar().is_tracked(&personal));
}
