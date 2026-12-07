use super::*;

use std::collections::HashSet;

use crate::store::registry::ARCHIVED_BY_CLEANUP;
use crate::store::session_kind::SessionKind;
use crate::usage::timeutil::DAY_MS;

const NOW_ISO: &str = "2026-02-10T12:00:00.000Z";
const OLD: &str = "2026-01-01T00:00:00.000Z";

fn now_ms() -> i64 {
    parse_iso_ms(NOW_ISO).unwrap()
}

fn session(id: &str) -> Session {
    Session {
        id: id.to_string(),
        kind: SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: format!("name {id}"),
        branch: Some(format!("feat/{id}")),
        base_branch: Some("main".to_string()),
        worktree_path: Some(format!("C:/worktrees/{id}")),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: OLD.to_string(),
        last_activity_at: OLD.to_string(),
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

/// Archived by cleanup `days_ago` days before the fixed clock.
fn cleanup_archived(id: &str, days_ago: i64) -> Session {
    let mut s = session(id);
    let at = now_ms() - days_ago * DAY_MS;
    s.archived_at = Some(crate::usage::timeutil::iso_date(at) + "T00:00:00.000Z");
    s.archived_by = Some(ARCHIVED_BY_CLEANUP.to_string());
    s
}

#[derive(Default)]
struct FakeProbe {
    deleting: HashSet<String>,
    visible: HashSet<String>,
    statuses: HashMap<String, SessionStatus>,
    merged: HashMap<String, MergedLookup>,
    blockers: HashMap<String, SkipReason>,
    merged_calls: std::sync::Mutex<Vec<String>>,
}

impl PlanProbe for FakeProbe {
    fn is_deleting(&self, id: &str) -> bool {
        self.deleting.contains(id)
    }
    fn is_visible(&self, id: &str) -> bool {
        self.visible.contains(id)
    }
    async fn status(&self, id: &str) -> Option<SessionStatus> {
        self.statuses.get(id).copied()
    }
    async fn merged(&self, session: &Session) -> MergedLookup {
        self.merged_calls.lock().unwrap().push(session.id.clone());
        self.merged
            .get(&session.id)
            .cloned()
            .unwrap_or(MergedLookup::NotMerged)
    }
    async fn delete_blocker(&self, session: &Session) -> Option<SkipReason> {
        self.blockers.get(&session.id).copied()
    }
}

fn merged() -> MergedLookup {
    MergedLookup::Merged {
        number: 42,
        url: "https://github.com/o/r/pull/42".to_string(),
        merged_at: "2026-01-02T00:00:00.000Z".to_string(),
    }
}

fn settings(archive: Option<u32>, delete: Option<u32>) -> SessionCleanup {
    SessionCleanup {
        archive_after_days: archive,
        delete_after_days: delete,
        delete_listed: false,
    }
}

async fn plan(probe: &FakeProbe, sessions: &[Session], s: SessionCleanup) -> CleanupPlan {
    plan_with(probe, sessions, s, now_ms(), NOW_ISO.to_string()).await
}

fn reasons(plan: &CleanupPlan, action: SkipAction) -> Vec<(String, SkipReason)> {
    plan.skipped
        .iter()
        .filter(|r| r.action == action)
        .map(|r| (r.session_id.clone(), r.reason))
        .collect()
}

#[tokio::test]
async fn should_archive_a_merged_session_with_its_pull_request() {
    let probe = FakeProbe {
        merged: HashMap::from([("a".to_string(), merged())]),
        ..Default::default()
    };
    let result = plan(&probe, &[session("a")], settings(Some(7), None)).await;
    assert_eq!(result.generated_at, NOW_ISO);
    assert_eq!(
        result.archive,
        vec![CleanupArchiveRow {
            session_id: "a".into(),
            title: "name a".into(),
            branch: "feat/a".into(),
            pr_number: 42,
            pr_merged_at: "2026-01-02T00:00:00.000Z".into(),
            last_activity_at: OLD.into(),
        }]
    );
    assert!(result.skipped.is_empty());
}

#[tokio::test]
async fn should_leave_unmerged_and_not_yet_old_sessions_unlisted() {
    let mut recent = session("recent");
    recent.last_activity_at = "2026-02-09T00:00:00.000Z".to_string();
    let probe = FakeProbe {
        merged: HashMap::from([("recent".to_string(), merged())]),
        ..Default::default()
    };
    let result = plan(
        &probe,
        &[session("open-pr"), recent],
        settings(Some(7), None),
    )
    .await;
    assert!(result.archive.is_empty() && result.skipped.is_empty());
    assert_eq!(*probe.merged_calls.lock().unwrap(), vec!["open-pr"]);
}

#[tokio::test]
async fn should_skip_the_personal_agent() {
    let mut personal = session("me");
    personal.kind = SessionKind::Personal;
    let result = plan(&FakeProbe::default(), &[personal], settings(Some(7), None)).await;
    assert_eq!(
        reasons(&result, SkipAction::Archive),
        vec![("me".into(), SkipReason::Personal)]
    );
}

#[tokio::test]
async fn should_skip_a_renamed_personal_agent_and_not_a_project_session_with_its_name() {
    let mut personal = session("me");
    personal.kind = SessionKind::Personal;
    personal.name = "Skippy".into();
    let mut lookalike = session("old-pr");
    lookalike.name = "Skippy".into();
    let result = plan(
        &FakeProbe::default(),
        &[personal, lookalike],
        settings(Some(7), None),
    )
    .await;
    let skipped = reasons(&result, SkipAction::Archive);
    assert!(skipped.contains(&("me".into(), SkipReason::Personal)));
    assert!(!skipped.iter().any(|(id, _)| id == "old-pr"));
}

#[tokio::test]
async fn should_skip_each_busy_state_without_a_lookup() {
    let probe = FakeProbe {
        deleting: HashSet::from(["del".to_string()]),
        visible: HashSet::from(["pane".to_string()]),
        statuses: HashMap::from([
            ("run".to_string(), SessionStatus::Working),
            ("need".to_string(), SessionStatus::NeedsYou),
            ("idle".to_string(), SessionStatus::Idle),
        ]),
        merged: HashMap::from([("idle".to_string(), merged())]),
        ..Default::default()
    };
    let rows: Vec<Session> = ["del", "run", "need", "pane", "idle"]
        .iter()
        .map(|id| session(id))
        .collect();
    let result = plan(&probe, &rows, settings(Some(7), None)).await;
    assert_eq!(
        reasons(&result, SkipAction::Archive),
        vec![
            ("del".into(), SkipReason::Deleting),
            ("run".into(), SkipReason::Running),
            ("need".into(), SkipReason::NeedsYou),
            ("pane".into(), SkipReason::OpenInPane),
        ]
    );
    assert_eq!(*probe.merged_calls.lock().unwrap(), vec!["idle"]);
    assert_eq!(result.archive.len(), 1);
}

#[tokio::test]
async fn should_skip_a_parent_with_a_live_child_but_not_one_with_only_archived_children() {
    let mut live_child = session("live-child");
    live_child.parent_session_id = Some("parent".into());
    let mut old_child = session("old-child");
    old_child.parent_session_id = Some("done-parent".into());
    old_child.archived_at = Some("2026-01-05T00:00:00.000Z".into());
    let probe = FakeProbe {
        merged: HashMap::from([
            ("done-parent".to_string(), merged()),
            ("live-child".to_string(), merged()),
        ]),
        ..Default::default()
    };
    let rows = [
        session("parent"),
        live_child,
        old_child,
        session("done-parent"),
    ];
    let result = plan(&probe, &rows, settings(Some(7), None)).await;
    assert_eq!(
        reasons(&result, SkipAction::Archive),
        vec![("parent".into(), SkipReason::HasChildren)]
    );
    let archived: Vec<&str> = result
        .archive
        .iter()
        .map(|r| r.session_id.as_str())
        .collect();
    assert_eq!(archived, ["live-child", "done-parent"]);
}

#[tokio::test]
async fn should_skip_an_unavailable_lookup_instead_of_archiving() {
    let probe = FakeProbe {
        merged: HashMap::from([("a".to_string(), MergedLookup::Unavailable)]),
        ..Default::default()
    };
    let result = plan(&probe, &[session("a")], settings(Some(7), None)).await;
    assert!(result.archive.is_empty());
    assert_eq!(
        reasons(&result, SkipAction::Archive),
        vec![("a".into(), SkipReason::PrUnavailable)]
    );
}

#[tokio::test]
async fn should_wait_for_the_period_after_a_late_merge() {
    let late = MergedLookup::Merged {
        number: 1,
        url: "https://github.com/o/r/pull/1".into(),
        merged_at: "2026-02-09T00:00:00.000Z".into(),
    };
    let probe = FakeProbe {
        merged: HashMap::from([("a".to_string(), late)]),
        ..Default::default()
    };
    let result = plan(&probe, &[session("a")], settings(Some(7), None)).await;
    assert!(result.archive.is_empty() && result.skipped.is_empty());
}

#[tokio::test]
async fn should_never_look_anything_up_when_archiving_is_never() {
    let probe = FakeProbe::default();
    let result = plan(&probe, &[session("a")], settings(None, None)).await;
    assert!(result.archive.is_empty() && result.skipped.is_empty());
    assert!(probe.merged_calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn should_list_every_delete_blocker_as_a_skipped_delete() {
    let probe = FakeProbe {
        deleting: HashSet::from(["del".to_string()]),
        visible: HashSet::from(["pane".to_string()]),
        statuses: HashMap::from([("run".to_string(), SessionStatus::Working)]),
        blockers: HashMap::from([
            ("dirty".to_string(), SkipReason::Uncommitted),
            ("ahead".to_string(), SkipReason::Unpushed),
            ("held".to_string(), SkipReason::Holder),
            ("broken".to_string(), SkipReason::Failed),
        ]),
        ..Default::default()
    };
    let rows: Vec<Session> = [
        "del", "run", "pane", "dirty", "ahead", "held", "broken", "clean",
    ]
    .iter()
    .enumerate()
    .map(|(i, id)| cleanup_archived(id, 30 - i as i64))
    .collect();
    let result = plan(&probe, &rows, settings(None, Some(7))).await;
    assert_eq!(
        reasons(&result, SkipAction::Delete),
        vec![
            ("del".into(), SkipReason::Deleting),
            ("run".into(), SkipReason::Running),
            ("pane".into(), SkipReason::OpenInPane),
            ("dirty".into(), SkipReason::Uncommitted),
            ("ahead".into(), SkipReason::Unpushed),
            ("held".into(), SkipReason::Holder),
            ("broken".into(), SkipReason::Failed),
        ]
    );
    let deleted: Vec<&str> = result
        .delete
        .iter()
        .map(|r| r.session_id.as_str())
        .collect();
    assert_eq!(deleted, ["clean"]);
}

#[tokio::test]
async fn should_never_list_a_hand_archived_or_not_yet_due_session_for_delete() {
    let mut by_hand = cleanup_archived("hand", 30);
    by_hand.archived_by = None;
    let fresh = cleanup_archived("fresh", 1);
    let result = plan(
        &FakeProbe::default(),
        &[by_hand, fresh],
        settings(None, Some(7)),
    )
    .await;
    assert!(result.delete.is_empty() && result.skipped.is_empty());
}

#[tokio::test]
async fn should_cap_deletes_at_ten_oldest_archive_first_and_count_the_rest() {
    let rows: Vec<Session> = (0..13)
        .map(|i| cleanup_archived(&format!("s{i:02}"), 20 + i))
        .collect();
    let result = plan(&FakeProbe::default(), &rows, settings(None, Some(7))).await;
    let ids: Vec<&str> = result
        .delete
        .iter()
        .map(|r| r.session_id.as_str())
        .collect();
    // Archived longest ago is `s12` (32 days), so the order runs s12 down to s03.
    let expected: Vec<String> = (3..13).rev().map(|i| format!("s{i:02}")).collect();
    assert_eq!(ids, expected.iter().map(String::as_str).collect::<Vec<_>>());
    assert_eq!(result.delete_capped, 3);
}

#[tokio::test]
async fn should_fill_the_cap_from_later_sessions_when_an_earlier_one_is_blocked() {
    let rows: Vec<Session> = (0..11)
        .map(|i| cleanup_archived(&format!("s{i:02}"), 40 - i))
        .collect();
    let probe = FakeProbe {
        blockers: HashMap::from([("s00".to_string(), SkipReason::Holder)]),
        ..Default::default()
    };
    let result = plan(&probe, &rows, settings(None, Some(7))).await;
    assert_eq!(result.delete.len(), DELETE_CAP);
    assert_eq!(result.delete_capped, 0);
    assert_eq!(
        reasons(&result, SkipAction::Delete),
        vec![("s00".into(), SkipReason::Holder)]
    );
}

#[tokio::test]
async fn should_not_change_the_rows_it_reads() {
    let mut rows = vec![session("a"), cleanup_archived("b", 30)];
    rows[0].parent_session_id = None;
    let before = serde_json::to_value(&rows).unwrap();
    let probe = FakeProbe {
        merged: HashMap::from([("a".to_string(), merged())]),
        ..Default::default()
    };
    let result = plan(&probe, &rows, settings(Some(7), Some(7))).await;
    assert_eq!((result.archive.len(), result.delete.len()), (1, 1));
    assert_eq!(serde_json::to_value(&rows).unwrap(), before);
}

#[test]
fn should_serialise_the_plan_in_the_contract_shape() {
    let plan = CleanupPlan {
        generated_at: NOW_ISO.into(),
        archive: vec![],
        delete: vec![],
        skipped: vec![CleanupSkippedRow {
            session_id: "a".into(),
            title: "t".into(),
            action: SkipAction::Delete,
            reason: SkipReason::OpenInPane,
        }],
        delete_capped: 2,
    };
    assert_eq!(
        serde_json::to_value(&plan).unwrap(),
        serde_json::json!({
            "generatedAt": NOW_ISO,
            "archive": [],
            "delete": [],
            "skipped": [{"sessionId": "a", "title": "t", "action": "delete", "reason": "open-in-pane"}],
            "deleteCapped": 2
        })
    );
}
