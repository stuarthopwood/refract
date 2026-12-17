// End to end on a scratch registry with real git worktrees and a fake `gh`. Every test takes
// `TEST_SERIAL` because the cleanup single-flight flag is process-wide.
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};

use serde_json::{json, Value};
use tokio::sync::Mutex as AsyncMutex;

use super::{sessions_cleanup_last, sessions_cleanup_preview, sessions_cleanup_run};
use crate::events::EventSink;
use crate::git::test_support::{init_repo, run_git};
use crate::git::worktrees::add_worktree_with_generated_name;
use crate::github::gh_fake;
use crate::ipc::{AppState, IpcError};
use crate::session::cleanup::scheduler::TEST_SERIAL;
use crate::session::cleanup::try_begin;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository, Session, ARCHIVED_BY_CLEANUP};
use crate::store::session_kind::SessionKind;
use crate::store::settings::SettingsStore;

const LONG_AGO: &str = "2026-01-01T00:00:00.000Z";
const ACTIVE_AT: &str = "2026-01-02T00:00:00.000Z";
const ARCHIVED_AT: &str = "2026-01-03T00:00:00.000Z";
const MERGED_AT: &str = "2026-01-05T00:00:00Z";

struct Fixture {
    state: AppState,
    repo: PathBuf,
    summaries: Arc<StdMutex<Vec<Value>>>,
    settings_changed: Arc<StdMutex<Vec<Value>>>,
}

#[derive(Clone, Copy)]
enum Kind {
    Live,
    ArchivedByCleanup,
    ArchivedByHand,
}

struct Seeded {
    id: String,
    branch: String,
    worktree: PathBuf,
}

async fn fixture(delete_after_days: Option<u32>) -> Fixture {
    let dir = crate::test_scratch::path(format!("refract-cleanup-ipc-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create registry dir");
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("settings"),
    ));
    let slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(slot.clone(), registry.clone());
    let summaries: Arc<StdMutex<Vec<Value>>> = Arc::default();
    let settings_changed: Arc<StdMutex<Vec<Value>>> = Arc::default();
    let sink = summaries.clone();
    events.set_cleanup_probe(move |value| sink.lock().unwrap().push(value.clone()));
    let sink = settings_changed.clone();
    events.set_settings_probe(move |value| sink.lock().unwrap().push(value.clone()));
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
    state
        .settings
        .lock()
        .await
        .set_session_cleanup(Some(7), delete_after_days)
        .await
        .expect("set periods");

    let repo = init_repo().await;
    let url = "https://github.com/acme/widgets.git";
    run_git(&repo, &["remote", "add", "origin", url]).await;
    // Makes the seed commit count as pushed, so a clean worktree has no unpushed commits.
    run_git(&repo, &["update-ref", "refs/remotes/origin/main", "main"]).await;
    state
        .registry
        .lock()
        .await
        .add_repository(Repository {
            id: "repo-1".into(),
            path: repo.to_string_lossy().into_owned(),
            name: "repo".into(),
            default_branch: "main".into(),
            added_at: LONG_AGO.into(),
            color: None,
            mcp_policy: None,
            restricted_folders: Vec::new(),
            trusted: false,
        })
        .await
        .expect("add repository");
    Fixture {
        state,
        repo,
        summaries,
        settings_changed,
    }
}

async fn seed(fx: &Fixture, kind: Kind) -> Seeded {
    let added = add_worktree_with_generated_name(
        &fx.repo,
        "main",
        crate::git::repo_trust::RepoTrust::Trusted,
    )
    .await
    .expect("create worktree");
    let id = uuid::Uuid::new_v4().to_string();
    let archived = !matches!(kind, Kind::Live);
    let session = Session {
        id: id.clone(),
        kind: SessionKind::Project,
        repository_id: Some("repo-1".into()),
        name: format!("session {}", &id[..8]),
        branch: Some(added.branch.clone()),
        base_branch: Some("main".into()),
        worktree_path: Some(added.worktree_path.to_string_lossy().into_owned()),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: LONG_AGO.into(),
        last_activity_at: ACTIVE_AT.into(),
        archived_at: archived.then(|| ARCHIVED_AT.to_string()),
        archived_by: matches!(kind, Kind::ArchivedByCleanup).then(|| ARCHIVED_BY_CLEANUP.into()),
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
    };
    fx.state
        .registry
        .lock()
        .await
        .add_session(session)
        .await
        .expect("add session");
    Seeded {
        id,
        branch: added.branch,
        worktree: added.worktree_path,
    }
}

fn pr(state: &str, merged_at: Option<&str>) -> Value {
    json!({
        "number": 12,
        "url": "https://github.com/acme/widgets/pull/12",
        "state": state,
        "mergedAt": merged_at,
        "headRepositoryOwner": { "login": "acme" },
    })
}

/// Answers each branch with its pull requests; a branch with no entry has none.
fn install_gh(answers: Vec<(String, Value)>) -> gh_fake::FakeGhGuard {
    gh_fake::install(move |args| {
        let branch = args
            .iter()
            .find_map(|a| a.strip_prefix("branch="))
            .unwrap_or("");
        let nodes: Vec<&Value> = answers
            .iter()
            .filter(|(b, _)| b == branch)
            .map(|(_, node)| node)
            .collect();
        let body = json!({ "data": { "repository": { "pullRequests": { "nodes": nodes } } } });
        gh_fake::success(body.to_string())
    })
}

async fn preview(fx: &Fixture) -> Result<Value, IpcError> {
    sessions_cleanup_preview(fx.state.clone(), vec![]).await
}

async fn run(fx: &Fixture, archive: &[&str], delete: &[&str]) -> Result<Value, IpcError> {
    let input = json!({ "archiveIds": archive, "deleteIds": delete });
    sessions_cleanup_run(fx.state.clone(), vec![input]).await
}

fn ids(plan: &Value, list: &str) -> Vec<String> {
    plan[list]
        .as_array()
        .expect("list")
        .iter()
        .map(|row| row["sessionId"].as_str().expect("id").to_string())
        .collect()
}

/// `(sessionId, action, reason)` for every skipped row.
fn skipped(value: &Value) -> Vec<(String, String, String)> {
    value["skipped"]
        .as_array()
        .expect("skipped")
        .iter()
        .map(|row| {
            let text = |key: &str| row[key].as_str().expect("text").to_string();
            (text("sessionId"), text("action"), text("reason"))
        })
        .collect()
}

async fn stored(fx: &Fixture, id: &str) -> Option<Session> {
    fx.state.registry.lock().await.get_session(id).cloned()
}

async fn sessions_json(fx: &Fixture) -> Value {
    serde_json::to_value(fx.state.registry.lock().await.snapshot().sessions).expect("json")
}

async fn on_disk(path: &Path) -> bool {
    tokio::fs::metadata(path).await.is_ok()
}

async fn delete_listed(fx: &Fixture) -> bool {
    fx.state
        .settings
        .lock()
        .await
        .get()
        .session_cleanup
        .delete_listed
}

#[tokio::test]
async fn should_change_nothing_but_delete_listed_when_previewing() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(Some(7)).await;
    let merged = seed(&fx, Kind::Live).await;
    let old = seed(&fx, Kind::ArchivedByCleanup).await;
    let _gh = install_gh(vec![(merged.branch.clone(), pr("MERGED", Some(MERGED_AT)))]);
    let before = sessions_json(&fx).await;

    let plan = preview(&fx).await.expect("preview");

    assert_eq!(ids(&plan, "archive"), vec![merged.id.clone()]);
    assert_eq!(ids(&plan, "delete"), vec![old.id.clone()]);
    assert_eq!(sessions_json(&fx).await, before);
    assert!(on_disk(&merged.worktree).await && on_disk(&old.worktree).await);
    assert!(delete_listed(&fx).await);
    assert_eq!(fx.settings_changed.lock().unwrap().len(), 1);
    assert_eq!(
        fx.settings_changed.lock().unwrap()[0]["sessionCleanup"]["deleteListed"],
        json!(true)
    );
    assert!(fx.summaries.lock().unwrap().is_empty());

    preview(&fx).await.expect("second preview");
    assert_eq!(
        fx.settings_changed.lock().unwrap().len(),
        1,
        "already listed"
    );
}

#[tokio::test]
async fn should_not_write_settings_when_previewing_without_a_delete_period() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(None).await;
    let _gh = install_gh(vec![]);

    preview(&fx).await.expect("preview");

    assert!(!delete_listed(&fx).await);
    assert!(fx.settings_changed.lock().unwrap().is_empty());
}

#[tokio::test]
async fn should_not_mark_listed_when_the_preview_lists_nothing_to_delete() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(Some(7)).await;
    seed(&fx, Kind::ArchivedByHand).await;
    let _gh = install_gh(vec![]);

    let plan = preview(&fx).await.expect("preview");

    assert!(ids(&plan, "delete").is_empty());
    assert!(!delete_listed(&fx).await);
    assert!(fx.settings_changed.lock().unwrap().is_empty());
}

#[tokio::test]
async fn should_archive_only_the_merged_session_on_a_manual_run() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(None).await;
    let merged = seed(&fx, Kind::Live).await;
    let open = seed(&fx, Kind::Live).await;
    let none = seed(&fx, Kind::Live).await;
    let closed = seed(&fx, Kind::Live).await;
    let _gh = install_gh(vec![
        (merged.branch.clone(), pr("MERGED", Some(MERGED_AT))),
        (open.branch.clone(), pr("OPEN", None)),
        (closed.branch.clone(), pr("CLOSED", None)),
    ]);

    let summary = run(&fx, &[&merged.id, &open.id, &none.id, &closed.id], &[])
        .await
        .expect("run");

    assert_eq!(summary["trigger"], json!("manual"));
    assert_eq!(summary["archived"], json!(1));
    let archived = stored(&fx, &merged.id).await.expect("kept in the registry");
    assert!(archived.archived_at.is_some());
    assert_eq!(archived.archived_by.as_deref(), Some(ARCHIVED_BY_CLEANUP));
    for other in [&open, &none, &closed] {
        let session = stored(&fx, &other.id).await.expect("still listed");
        assert!(session.archived_at.is_none(), "{} was archived", other.id);
    }
}

#[tokio::test]
async fn should_delete_a_cleanup_archived_session_through_delete_core() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(Some(7)).await;
    let old = seed(&fx, Kind::ArchivedByCleanup).await;
    let _gh = install_gh(vec![]);

    let summary = run(&fx, &[], &[&old.id]).await.expect("run");

    assert_eq!(summary["deleted"], json!(1));
    assert!(summary["freedBytes"].is_u64());
    assert!(stored(&fx, &old.id).await.is_none());
    assert!(!on_disk(&old.worktree).await);
}

#[tokio::test]
async fn should_skip_a_dirty_session_and_one_with_unpushed_commits() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(Some(7)).await;
    let dirty = seed(&fx, Kind::ArchivedByCleanup).await;
    let ahead = seed(&fx, Kind::ArchivedByCleanup).await;
    tokio::fs::write(dirty.worktree.join("notes.txt"), "unsaved\n")
        .await
        .expect("dirty the worktree");
    run_git(
        &ahead.worktree,
        &["commit", "--allow-empty", "-q", "-m", "wip"],
    )
    .await;
    let _gh = install_gh(vec![]);

    // The run plans again and reports the plan's reason for each id it refuses, so one plan
    // covers both the skip reasons and that nothing was deleted; a separate preview doubled the
    // git work (#476).
    let summary = run(&fx, &[], &[&dirty.id, &ahead.id]).await.expect("run");

    assert_eq!(summary["deleted"], json!(0));
    let rows = skipped(&summary);
    let row = |id: &str, reason: &str| (id.to_string(), "delete".to_string(), reason.to_string());
    assert!(rows.contains(&row(&dirty.id, "uncommitted")));
    assert!(rows.contains(&row(&ahead.id, "unpushed")));
    for kept in [&dirty, &ahead] {
        assert!(stored(&fx, &kept.id).await.is_some());
        assert!(on_disk(&kept.worktree).await);
    }
}

#[tokio::test]
async fn should_never_list_or_delete_a_hand_archived_session() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(Some(7)).await;
    let hand = seed(&fx, Kind::ArchivedByHand).await;
    let _gh = install_gh(vec![]);

    let plan = preview(&fx).await.expect("preview");
    assert!(ids(&plan, "delete").is_empty());
    assert!(skipped(&plan).iter().all(|(id, _, _)| id != &hand.id));

    let summary = run(&fx, &[], &[&hand.id]).await.expect("run");

    assert_eq!(summary["deleted"], json!(0));
    assert!(stored(&fx, &hand.id).await.is_some());
    assert!(on_disk(&hand.worktree).await);
}

#[tokio::test]
async fn should_refuse_a_preview_and_a_run_while_another_run_is_in_flight() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(Some(7)).await;
    let _gh = install_gh(vec![]);
    let in_flight = try_begin().expect("no other run holds the flag");

    let from_preview = preview(&fx).await.expect_err("preview must refuse");
    let from_run = run(&fx, &[], &[]).await.expect_err("run must refuse");

    assert_eq!(from_preview.code, "cleanup-running");
    assert_eq!(from_run.code, "cleanup-running");
    assert!(!delete_listed(&fx).await);
    drop(in_flight);
    run(&fx, &[], &[]).await.expect("free again");
}

#[tokio::test]
async fn should_post_the_summary_once_per_run_and_never_for_an_empty_run() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(None).await;
    let merged = seed(&fx, Kind::Live).await;
    let _gh = install_gh(vec![(merged.branch.clone(), pr("MERGED", Some(MERGED_AT)))]);
    assert_eq!(
        sessions_cleanup_last(fx.state.clone(), vec![])
            .await
            .unwrap(),
        Value::Null
    );

    run(&fx, &[], &[]).await.expect("empty run");
    assert!(fx.summaries.lock().unwrap().is_empty());
    assert_eq!(
        sessions_cleanup_last(fx.state.clone(), vec![])
            .await
            .unwrap(),
        Value::Null
    );

    let summary = run(&fx, &[&merged.id], &[]).await.expect("run");
    assert_eq!(
        fx.summaries.lock().unwrap().as_slice(),
        std::slice::from_ref(&summary)
    );
    let last = sessions_cleanup_last(fx.state.clone(), vec![])
        .await
        .unwrap();
    assert_eq!(last, summary);

    run(&fx, &[], &[]).await.expect("empty run again");
    assert_eq!(fx.summaries.lock().unwrap().len(), 1);
    let last = sessions_cleanup_last(fx.state.clone(), vec![])
        .await
        .unwrap();
    assert_eq!(last, summary, "an empty run leaves the last run alone");
}

#[tokio::test]
async fn should_archive_nothing_when_gh_fails() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(None).await;
    let merged = seed(&fx, Kind::Live).await;
    let _gh = gh_fake::install(|_| gh_fake::failure("gh: not logged in"));

    let plan = preview(&fx).await.expect("preview");
    assert!(ids(&plan, "archive").is_empty());
    let row = (
        merged.id.clone(),
        "archive".to_string(),
        "pr-unavailable".to_string(),
    );
    assert!(skipped(&plan).contains(&row));

    let summary = run(&fx, &[&merged.id], &[]).await.expect("run");

    assert_eq!(summary["archived"], json!(0));
    assert!(stored(&fx, &merged.id)
        .await
        .expect("listed")
        .archived_at
        .is_none());
    assert!(fx.summaries.lock().unwrap().is_empty());
}

#[tokio::test]
async fn should_reject_a_run_with_too_many_ids_or_an_id_that_is_too_long() {
    let _serial = TEST_SERIAL.lock().await;
    let fx = fixture(None).await;
    let _gh = install_gh(vec![]);
    let many: Vec<String> = (0..201).map(|n| format!("id-{n}")).collect();
    let limit: Vec<String> = (0..200).map(|n| format!("id-{n}")).collect();
    let too_long = "x".repeat(257);
    let longest = "x".repeat(256);
    let send = |input: Value| sessions_cleanup_run(fx.state.clone(), vec![input]);

    for bad in [
        json!({ "archiveIds": many, "deleteIds": [] }),
        json!({ "archiveIds": [], "deleteIds": many }),
        json!({ "archiveIds": [too_long], "deleteIds": [] }),
        json!({ "archiveIds": [], "deleteIds": [""] }),
        json!({ "archiveIds": [] }),
    ] {
        let err = send(bad).await.expect_err("must be rejected");
        assert_eq!(err.code, "invalid-argument");
    }
    assert_eq!(
        sessions_cleanup_run(fx.state.clone(), vec![])
            .await
            .unwrap_err()
            .code,
        "invalid-argument"
    );
    send(json!({ "archiveIds": limit, "deleteIds": [longest] }))
        .await
        .expect("the limits themselves are allowed");
}
