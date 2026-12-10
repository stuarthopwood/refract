use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use super::*;
use crate::agent_tools::router::DENIED;
use crate::git::test_support::init_repo;
use crate::ipc::sessions_lifecycle::delete_pending::ConfirmedCounts;
use crate::store::registry::{RegistryStore, Repository, SessionPatch};
use crate::store::session_kind::SessionKind;

/// A change made to the registry while the approval card is open.
pub(in crate::agent_tools) enum WhileAsking {
    Remove(String),
    Add(Box<Session>),
    Rename(String),
    Unparent(String),
}

/// Stands in for the running app: records every action in order and applies archive and restore
/// to a real registry, so tree rules read what a tool just wrote.
pub(in crate::agent_tools) struct FakeHost {
    /// Read `delete_counts` from the row's worktree folder instead of `worktree_counts`.
    pub real_counts: bool,
    pub caller: String,
    pub registry: SharedRegistry,
    pub yolo: bool,
    pub approve: bool,
    pub statuses: Mutex<HashMap<String, String>>,
    pub deleting: Mutex<HashSet<String>>,
    pub cards: Mutex<Vec<PendingRequest>>,
    pub calls: Mutex<Vec<String>>,
    pub precheck_error: Mutex<Option<(String, String)>>,
    /// What `delete_counts` reports (first count -1 unreadable, -2 missing, -3 deleting), and `delete`'s last call.
    pub worktree_counts: Mutex<(i64, i64)>,
    pub deleted_with: Mutex<Vec<ConfirmedCounts>>,
    pub shutdowns: Mutex<Vec<String>>,
    pub archive_fails: Mutex<Option<String>>,
    pub while_asking: Mutex<Option<WhileAsking>>,
    pub probe: super::hooks::Probe,
}

impl EndHost for FakeHost {
    fn caller_id(&self) -> &str {
        &self.caller
    }
    fn call_id(&self) -> &str {
        "call-1"
    }
    fn registry(&self) -> &SharedRegistry {
        &self.registry
    }
    fn is_deleting(&self, id: &str) -> bool {
        self.deleting.lock().unwrap().contains(id)
    }
    async fn is_yolo(&self) -> bool {
        self.yolo
    }
    async fn ask(&self, card: PendingRequest) -> Result<(), ToolError> {
        self.cards.lock().unwrap().push(card);
        let change = self.while_asking.lock().unwrap().take();
        match change {
            Some(WhileAsking::Remove(id)) => {
                self.registry
                    .lock()
                    .await
                    .remove_session(&id)
                    .await
                    .unwrap();
            }
            Some(WhileAsking::Add(session)) => {
                self.registry
                    .lock()
                    .await
                    .add_session(*session)
                    .await
                    .unwrap();
            }
            Some(WhileAsking::Unparent(id)) => super::hooks::unparent(self, &id).await,
            Some(WhileAsking::Rename(id)) => {
                self.registry
                    .lock()
                    .await
                    .update_session_name(&id, "renamed".into())
                    .await
                    .unwrap();
            }
            None => {}
        }
        if self.approve {
            Ok(())
        } else {
            Err(ToolError::new(DENIED, "the developer denied this action"))
        }
    }
    async fn is_running(&self, id: &str) -> bool {
        let statuses = self.statuses.lock().unwrap();
        !statuses
            .get(id)
            .is_some_and(|status| status.starts_with("stopped"))
    }
    async fn is_paused(&self, id: &str) -> bool {
        let statuses = self.statuses.lock().unwrap();
        statuses
            .get(id)
            .is_some_and(|status| matches!(status.as_str(), "paused" | "pausing" | "stopped+held"))
    }
    async fn archive(&self, id: &str) -> Result<(), ToolError> {
        if self.archive_fails.lock().unwrap().as_deref() == Some(id) {
            return Err(ToolError::new("registry_error", "the registry refused"));
        }
        self.calls.lock().unwrap().push(format!("archive:{id}"));
        let event = format!("archive:{id}");
        self.probe.events.lock().unwrap().push(event);
        self.patch_archived(id, Some("2026-02-01T00:00:00.000Z".into()))
            .await
    }
    async fn restore(&self, id: &str) -> Result<(), ToolError> {
        self.calls.lock().unwrap().push(format!("restore:{id}"));
        let sessions = self.registry.lock().await.snapshot().sessions;
        let parent = sessions
            .iter()
            .find(|s| s.id == id)
            .and_then(|s| s.parent_session_id.clone());
        if let Some(parent) = parent {
            let live = crate::store::session_tree::live_children(&sessions, &parent).count();
            if live >= crate::store::session_tree::MAX_LIVE_CHILDREN {
                return Err(ToolError::new(
                    CHILD_LIMIT,
                    "the parent has 4 live children",
                ));
            }
        }
        self.patch_archived(id, None).await
    }
    async fn stop(&self, id: &str) -> Result<(), ToolError> {
        self.calls.lock().unwrap().push(format!("stop:{id}"));
        Ok(())
    }
    async fn pause(&self, id: &str) -> Result<(), ToolError> {
        self.calls.lock().unwrap().push(format!("pause:{id}"));
        Ok(())
    }
    async fn resume(&self, id: &str) -> Result<(), ToolError> {
        self.calls.lock().unwrap().push(format!("resume:{id}"));
        Ok(())
    }
    async fn delete_precheck(&self, id: &str) -> Result<(), ToolError> {
        self.calls.lock().unwrap().push(format!("precheck:{id}"));
        match self.precheck_error.lock().unwrap().clone() {
            Some((code, message)) => Err(ToolError::new(&code, message)),
            None => Ok(()),
        }
    }
    async fn delete_counts(&self, id: &str) -> Result<ConfirmedCounts, ToolError> {
        if self.real_counts {
            return self.counts_from_disk(id).await;
        }
        let (uncommitted, unpushed) = *self.worktree_counts.lock().unwrap();
        match uncommitted {
            -1 => Err(ToolError::new(DELETE_REFUSED, "the repo cannot be read")),
            -2 => Err(ToolError::new(NOT_FOUND, "no Session has that id")),
            -3 => Err(ToolError::new(INVALID_STATE, "a delete is already running")),
            _ => Ok(ConfirmedCounts {
                uncommitted,
                unpushed,
            }),
        }
    }
    async fn delete(&self, id: &str, shown: ConfirmedCounts) -> Result<(), ToolError> {
        self.calls.lock().unwrap().push(format!("delete:{id}"));
        self.deleted_with.lock().unwrap().push(shown);
        Ok(())
    }
    async fn shutdown(&self, id: &str) {
        super::hooks::shut_down(self, id).await;
    }
}

impl FakeHost {
    /// The counts the running app reads, from the row's real worktree folder and its Project.
    async fn counts_from_disk(&self, id: &str) -> Result<ConfirmedCounts, ToolError> {
        let (session, repository) = {
            let registry = self.registry.lock().await;
            let session = registry.get_session(id).unwrap().clone();
            let repository = registry
                .get_repository(session.repository_id.as_deref().unwrap())
                .unwrap()
                .clone();
            (session, repository)
        };
        let binding = session.project_binding().unwrap();
        crate::ipc::sessions_lifecycle::delete_core::counts_of(
            &repository,
            std::path::Path::new(binding.worktree_path),
            binding.branch,
        )
        .await
        .map_err(delete_error)
    }

    async fn patch_archived(&self, id: &str, at: Option<String>) -> Result<(), ToolError> {
        self.registry
            .lock()
            .await
            .update_session(
                id,
                SessionPatch {
                    archived_at: Some(at),
                    ..Default::default()
                },
            )
            .await
            .map(|_| ())
            .map_err(|e| ToolError::new("registry_error", format!("{e:?}")))
    }

    pub fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }

    pub fn card_count(&self) -> usize {
        self.cards.lock().unwrap().len()
    }

    /// The `must_ask` flag of every card raised, in order.
    pub fn must_asks(&self) -> Vec<bool> {
        self.cards
            .lock()
            .unwrap()
            .iter()
            .map(|card| match card {
                PendingRequest::Approval { must_ask, .. } => *must_ask,
                other => panic!("expected an approval card, got {other:?}"),
            })
            .collect()
    }
}

pub(in crate::agent_tools) fn row(id: &str, repo: &str, parent: Option<&str>) -> Session {
    Session {
        id: id.into(),
        kind: SessionKind::Project,
        repository_id: Some(repo.into()),
        name: format!("name-{id}"),
        branch: Some(id.into()),
        base_branch: Some("main".into()),
        worktree_path: Some(format!("C:/worktrees/{id}")),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-01-01T00:00:00.000Z".into(),
        last_activity_at: "2026-01-01T00:00:00.000Z".into(),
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
        parent_session_id: parent.map(str::to_string),
    }
}

/// A registry holding `rows` in the Projects `repo` and `elsewhere`; the caller is `me`, not in
/// `yolo`, and the developer approves.
pub(in crate::agent_tools) async fn host(rows: Vec<Session>) -> FakeHost {
    host_in("repo", rows).await
}

/// Like `host`, but the first Project is `repo`, so a test that needs the process-wide tree gate to
/// itself gives its rows a repository id no other test uses.
pub(in crate::agent_tools) async fn host_in(repo: &str, rows: Vec<Session>) -> FakeHost {
    let repos = [init_repo().await, init_repo().await];
    let dir = crate::test_scratch::path(format!("refract-end-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    for (id, repo) in [repo, "elsewhere"].into_iter().zip(&repos) {
        store
            .add_repository(Repository {
                id: id.into(),
                path: repo.to_string_lossy().into_owned(),
                name: id.into(),
                default_branch: "main".into(),
                added_at: "2026-01-01T00:00:00.000Z".into(),
                color: None,
                mcp_policy: None,
                restricted_folders: Vec::new(),
                trusted: false,
            })
            .await
            .unwrap();
    }
    for session in rows {
        store.add_session(session).await.unwrap();
    }
    FakeHost {
        real_counts: false,
        caller: "me".into(),
        registry: Arc::new(AsyncMutex::new(store)),
        yolo: false,
        approve: true,
        statuses: Mutex::new(HashMap::new()),
        deleting: Mutex::new(HashSet::new()),
        cards: Mutex::new(Vec::new()),
        calls: Mutex::new(Vec::new()),
        precheck_error: Mutex::new(None),
        worktree_counts: Mutex::new((0, 0)),
        deleted_with: Mutex::new(Vec::new()),
        shutdowns: Mutex::new(Vec::new()),
        archive_fails: Mutex::new(None),
        while_asking: Mutex::new(None),
        probe: super::hooks::Probe {
            repo: repo.into(),
            ..Default::default()
        },
    }
}

fn code<T: std::fmt::Debug>(result: Result<T, ToolError>) -> String {
    result.expect_err("expected a tool error").code
}

pub(in crate::agent_tools) fn parts(card: &PendingRequest) -> (String, Vec<String>) {
    let PendingRequest::Approval {
        target, details, ..
    } = card
    else {
        panic!("expected an approval card");
    };
    (target.clone(), details.clone())
}

/// me -> kid -> grandkid, plus an unrelated root `other` and a Project `elsewhere` Session.
fn tree() -> Vec<Session> {
    vec![
        row("me", "repo", None),
        row("kid", "repo", Some("me")),
        row("grandkid", "repo", Some("kid")),
        row("other", "repo", None),
        row("foreign", "elsewhere", None),
    ]
}

#[test]
fn parse_args_reads_the_id_and_defaults_include_children_to_false() {
    let parsed = parse_args(EndTool::Stop, &json!({ "id": "kid" })).unwrap();
    assert_eq!(
        parsed,
        EndArgs {
            id: "kid".into(),
            include_children: false
        }
    );
    let cascade = parse_args(
        EndTool::Archive,
        &json!({ "id": "kid", "include_children": true }),
    )
    .unwrap();
    assert!(cascade.include_children);
}

#[test]
fn parse_args_refuses_missing_empty_and_wrong_typed_fields() {
    for args in [
        json!({}),
        json!({ "id": "" }),
        json!({ "id": "   " }),
        json!({ "id": 7 }),
        json!({ "id": null }),
        json!({ "id": "kid", "include_children": "yes" }),
        json!({ "id": "kid", "include_children": 1 }),
        json!({ "id": "kid", "extra": true }),
        json!("kid"),
    ] {
        assert_eq!(
            code(parse_args(EndTool::Archive, &args)),
            INVALID_INPUT,
            "{args}"
        );
    }
}

#[test]
fn only_archive_takes_include_children() {
    let args = json!({ "id": "kid", "include_children": true });
    for tool in EndTool::ALL.into_iter().filter(|t| *t != EndTool::Archive) {
        assert_eq!(code(parse_args(tool, &args)), INVALID_INPUT, "{tool:?}");
    }
}

#[test]
fn refuse_target_allows_a_descendant_and_an_unrelated_session() {
    let sessions = tree();
    for target in ["kid", "grandkid", "other"] {
        let row = refuse_target(&sessions, "me", target).unwrap();
        assert_eq!(row.id, target);
    }
}

#[test]
fn refuse_target_refuses_the_caller_itself() {
    assert_eq!(code(refuse_target(&tree(), "kid", "kid")), INVALID_TARGET);
}

#[test]
fn refuse_target_refuses_the_parent() {
    assert_eq!(code(refuse_target(&tree(), "kid", "me")), INVALID_TARGET);
}

#[test]
fn refuse_target_refuses_the_grandparent() {
    assert_eq!(
        code(refuse_target(&tree(), "grandkid", "me")),
        INVALID_TARGET
    );
}

#[test]
fn refuse_target_refuses_the_personal_agent() {
    let mut personal = row("pa", "repo", None);
    personal.kind = SessionKind::Personal;
    let mut sessions = tree();
    sessions.push(personal);
    assert_eq!(code(refuse_target(&sessions, "me", "pa")), INVALID_TARGET);
}

#[test]
fn refuse_target_names_the_personal_agent_by_its_live_name() {
    for name in ["Assistant", "Skippy"] {
        let mut personal = row("pa", "repo", None);
        personal.kind = SessionKind::Personal;
        personal.name = name.into();
        let mut sessions = tree();
        sessions.push(personal);
        let err = refuse_target(&sessions, "me", "pa").unwrap_err();
        assert_eq!(
            err.message,
            format!("{name} (your Personal Agent) can't be changed with this tool.")
        );
    }
}

#[test]
fn refuse_target_hides_an_unknown_session() {
    assert_eq!(code(refuse_target(&tree(), "me", "ghost")), NOT_FOUND);
}

#[test]
fn refuse_target_hides_a_session_of_another_project() {
    assert_eq!(code(refuse_target(&tree(), "me", "foreign")), NOT_FOUND);
}

#[test]
fn refuse_target_cancels_when_the_caller_is_gone() {
    assert_eq!(code(refuse_target(&tree(), "ghost", "kid")), CANCELLED);
}

#[test]
fn ancestors_stop_at_a_loop_or_a_missing_parent() {
    let sessions = tree();
    assert_eq!(ancestors_of(&sessions, "grandkid"), vec!["kid", "me"]);
    let looped = vec![
        row("a", "repo", Some("b")),
        row("b", "repo", Some("a")),
        row("c", "repo", Some("missing")),
    ];
    assert_eq!(ancestors_of(&looped, "a"), vec!["b"]);
    assert!(ancestors_of(&looped, "c").is_empty());
}

#[test]
fn needs_card_follows_the_approval_table() {
    use EndTool::*;
    // (tool, asks inside the own tree when not in yolo); outside it every one asks unless yolo.
    let table = [
        (Archive, true),
        (Stop, true),
        (Pause, false),
        (Resume, false),
        (Unarchive, false),
    ];
    for (tool, asks) in table {
        for clean in [false, true] {
            assert!(needs_card(tool, false, clean, false), "{tool:?}");
            assert_eq!(needs_card(tool, true, clean, false), asks, "{tool:?}");
            assert!(!needs_card(tool, false, clean, true), "{tool:?}");
            assert!(!needs_card(tool, true, clean, true), "{tool:?}");
        }
    }
    // Delete skips the card only for a clean Session in the own tree, in every mode.
    for yolo in [false, true] {
        assert!(needs_card(Delete, false, false, yolo));
        assert!(needs_card(Delete, false, true, yolo));
        assert!(needs_card(Delete, true, false, yolo));
        assert!(!needs_card(Delete, true, true, yolo));
    }
}

#[test]
fn a_cascade_card_lists_every_session_with_its_short_id() {
    let sessions = tree();
    let ids: Vec<String> = ["kid", "grandkid"].map(String::from).to_vec();
    let (title, details) = parts(&card_for(
        EndTool::Archive,
        "call-1",
        &labels_for(&sessions, &ids, &[true, true]),
        false,
        None,
    ));
    assert_eq!(title, "Archive 2 Sessions");
    assert_eq!(
        details,
        [
            "kid name-kid (Below the calling Session)",
            "grandkid name-grandkid (Below the calling Session)"
        ]
    );
}

#[test]
fn a_card_tells_a_lookalike_name_apart_by_id_and_parent() {
    let mut sessions = tree();
    let mut twin = row("0123456789abcdef", "repo", Some("kid"));
    twin.name = "name-other".into();
    sessions.push(twin);
    let ids = |id: &str| vec![id.to_string()];
    let (real, real_details) = parts(&card_for(
        EndTool::Stop,
        "call-1",
        &labels_for(&sessions, &ids("other"), &[false]),
        false,
        None,
    ));
    let (fake, fake_details) = parts(&card_for(
        EndTool::Stop,
        "call-1",
        &labels_for(&sessions, &ids("0123456789abcdef"), &[true]),
        false,
        None,
    ));
    assert_eq!(real, "Stop Session other name-other");
    assert_eq!(fake, "Stop Session 01234567 name-other");
    assert_ne!(real_details, fake_details);
    assert_eq!(
        fake_details,
        ["Below the calling Session", "Child of name-kid"]
    );
    assert_eq!(
        real_details,
        ["Outside this Session's tree", "Branch other"]
    );
}

#[test]
fn single_card_titles_name_the_session_and_the_tool() {
    let labels = labels_for(&tree(), &["other".to_string()], &[false]);
    for (tool, title) in [
        (EndTool::Archive, "Archive Session other name-other"),
        (EndTool::Unarchive, "Unarchive Session other name-other"),
        (EndTool::Stop, "Stop Session other name-other"),
        (EndTool::Pause, "Pause Session other name-other"),
        (EndTool::Resume, "Resume Session other name-other"),
    ] {
        let card = card_for(tool, "call-1", &labels, false, None);
        assert_eq!(
            parts(&card),
            (
                title.to_string(),
                vec!["Outside this Session's tree".into(), "Branch other".into()]
            )
        );
        let PendingRequest::Approval { tool: named, .. } = card else {
            panic!("expected an approval card");
        };
        assert_eq!(named, tool.name());
    }
}

fn counts(uncommitted: i64, unpushed: i64) -> Option<ConfirmedCounts> {
    Some(ConfirmedCounts {
        uncommitted,
        unpushed,
    })
}

#[test]
fn a_delete_card_warns_about_children_only_when_there_are_some() {
    let labels = labels_for(&tree(), &["other".to_string()], &[false]);
    let clean = counts(0, 0);
    let (title, plain) = parts(&card_for(EndTool::Delete, "call-1", &labels, false, clean));
    assert_eq!(title, "Delete Session other name-other");
    assert_eq!(
        plain,
        vec![
            "Outside this Session's tree",
            "Branch other",
            "Its worktree and Conversations are removed."
        ]
    );
    let (_, with_children) = parts(&card_for(EndTool::Delete, "call-1", &labels, true, clean));
    assert_eq!(with_children.len(), 4);
    assert!(with_children[3].contains("become root Sessions"));
}

#[test]
fn a_delete_card_names_the_work_a_dirty_worktree_would_lose() {
    let labels = labels_for(&tree(), &["other".to_string()], &[false]);
    let lines = |lost| parts(&card_for(EndTool::Delete, "call-1", &labels, false, lost)).1;

    assert_eq!(
        lines(counts(3, 1))[2],
        "Deleting loses 3 uncommitted files and 1 unpushed commit."
    );
    assert_eq!(lines(counts(1, 0))[2], "Deleting loses 1 uncommitted file.");
    assert_eq!(lines(counts(0, 2))[2], "Deleting loses 2 unpushed commits.");
    assert_eq!(lines(counts(0, 0)).len(), 3, "a clean one adds no line");
}

#[tokio::test]
async fn the_fake_host_applies_archive_and_enforces_the_live_child_limit() {
    let mut rows = vec![row("me", "repo", None)];
    for id in ["a", "b", "c", "d"] {
        rows.push(row(id, "repo", Some("me")));
    }
    let mut archived = row("old", "repo", Some("me"));
    archived.archived_at = Some("2026-01-02T00:00:00.000Z".into());
    rows.push(archived);
    let fake = host(rows).await;
    assert_eq!(code(fake.restore("old").await), CHILD_LIMIT);
    fake.archive("a").await.unwrap();
    fake.restore("old").await.unwrap();
    assert_eq!(fake.calls(), ["restore:old", "archive:a", "restore:old"]);
}

#[test]
fn a_session_counts_as_running_by_status_or_process_but_not_for_held_messages_alone() {
    use crate::session::agent::SessionStatus;
    assert!(counts_as_running(SessionStatus::Idle, false));
    assert!(counts_as_running(SessionStatus::Working, false));
    assert!(counts_as_running(SessionStatus::Stopped, true));
    // A stopped agent holding queued messages has neither.
    assert!(!counts_as_running(SessionStatus::Stopped, false));
}

#[test]
fn ipc_errors_map_not_found_and_keep_every_other_code() {
    use crate::ipc::IpcError;
    assert_eq!(
        ipc_error(IpcError::new("not-found", "Session not found: x")).code,
        NOT_FOUND
    );
    assert_eq!(
        ipc_error(IpcError::new("session-archived", "archived")).code,
        "session-archived"
    );
}

#[test]
fn restore_errors_map_child_limit_and_not_found_to_the_contract_codes() {
    use crate::ipc::IpcError;
    assert_eq!(
        restore_error(IpcError::new("child-limit", "full")).code,
        CHILD_LIMIT
    );
    assert_eq!(
        restore_error(IpcError::new("not-found", "Session not found: x")).code,
        NOT_FOUND
    );
}

#[tokio::test]
async fn delete_errors_use_the_contract_codes() {
    use crate::ipc::sessions_lifecycle::delete_in_flight;
    use crate::ipc::IpcError;
    let missing = delete_error(IpcError::new("not-found", "Session not found: x"));
    assert_eq!(missing.code, NOT_FOUND);
    // The real refusal after a real claim, so a reworded message cannot make this pass by luck.
    let id = format!("delete-error-{}", uuid::Uuid::new_v4());
    let _claim = delete_in_flight::claim(&id).unwrap();
    let running = delete_error(delete_in_flight::refuse_if_deleting(&id).unwrap_err());
    assert_eq!(running.code, INVALID_STATE);
    let held = delete_error(IpcError::new("worktree-busy", "A program holds a file."));
    assert_eq!(held.code, DELETE_REFUSED);
}
