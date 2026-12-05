use super::*;

use std::collections::HashMap;
use std::sync::Mutex;

use crate::github::pr_merged::MergedLookup;
use crate::session::cleanup::plan::DELETE_CAP;
use crate::session::SessionStatus;
use crate::store::registry::ARCHIVED_BY_CLEANUP;
use crate::store::session_kind::SessionKind;
use crate::usage::timeutil::{parse_iso_ms, DAY_MS};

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

fn cleanup_archived(id: &str) -> Session {
    let mut s = session(id);
    let at = now_ms() - 30 * DAY_MS;
    s.archived_at = Some(crate::usage::timeutil::iso_date(at) + "T00:00:00.000Z");
    s.archived_by = Some(ARCHIVED_BY_CLEANUP.to_string());
    s
}

#[derive(Default)]
struct FakeOps {
    merged_ids: Vec<String>,
    running: Vec<String>,
    sizes: HashMap<String, u64>,
    errors: HashMap<String, (&'static str, &'static str)>,
    calls: Mutex<Vec<String>>,
    /// Blocks a delete only from the second `delete_blocker` call on, as a program starting after
    /// the plan was built would.
    late_blockers: HashMap<String, SkipReason>,
    blocker_calls: Mutex<HashMap<String, u32>>,
}

impl FakeOps {
    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

impl PlanProbe for FakeOps {
    fn is_deleting(&self, _id: &str) -> bool {
        false
    }
    fn is_visible(&self, _id: &str) -> bool {
        false
    }
    async fn status(&self, id: &str) -> Option<SessionStatus> {
        self.running
            .iter()
            .any(|r| r == id)
            .then_some(SessionStatus::Working)
    }
    async fn merged(&self, session: &Session) -> MergedLookup {
        if self.merged_ids.contains(&session.id) {
            MergedLookup::Merged {
                number: 42,
                url: "https://github.com/o/r/pull/42".to_string(),
                merged_at: "2026-01-02T00:00:00.000Z".to_string(),
            }
        } else {
            MergedLookup::NotMerged
        }
    }
    async fn delete_blocker(&self, session: &Session) -> Option<SkipReason> {
        let mut calls = self.blocker_calls.lock().unwrap();
        let seen = calls.entry(session.id.clone()).or_insert(0);
        *seen += 1;
        if *seen < 2 {
            return None;
        }
        self.late_blockers.get(&session.id).copied()
    }
}

impl CleanupOps for FakeOps {
    async fn archive(&self, id: &str) -> Result<(), IpcError> {
        self.calls.lock().unwrap().push(format!("archive:{id}"));
        match self.errors.get(id) {
            Some((code, message)) => Err(IpcError::new(code, *message)),
            None => Ok(()),
        }
    }
    async fn delete(&self, session: &Session) -> Result<(), IpcError> {
        self.calls
            .lock()
            .unwrap()
            .push(format!("delete:{}", session.id));
        match self.errors.get(session.id.as_str()) {
            Some((code, message)) => Err(IpcError::new(code, *message)),
            None => Ok(()),
        }
    }
    async fn folder_size(&self, session: &Session) -> Option<u64> {
        self.sizes.get(&session.id).copied()
    }
}

fn settings(delete_listed: bool) -> SessionCleanup {
    SessionCleanup {
        archive_after_days: Some(7),
        delete_after_days: Some(7),
        delete_listed,
    }
}

fn ids(archive: &[&str], delete: &[&str]) -> CleanupIds {
    CleanupIds {
        archive: archive.iter().map(|s| s.to_string()).collect(),
        delete: delete.iter().map(|s| s.to_string()).collect(),
    }
}

async fn run(
    ops: &FakeOps,
    sessions: &[Session],
    listed: bool,
    ids: CleanupIds,
    trigger: Trigger,
) -> CleanupSummary {
    run_with(
        ops,
        sessions,
        settings(listed),
        &ids,
        trigger,
        now_ms(),
        NOW_ISO.to_string(),
    )
    .await
}

#[tokio::test]
async fn should_archive_an_eligible_id_and_skip_one_that_is_no_longer_eligible() {
    let ops = FakeOps {
        merged_ids: vec!["a".into()],
        ..Default::default()
    };
    let sessions = [session("a"), session("b")];

    let summary = run(
        &ops,
        &sessions,
        false,
        ids(&["a", "b"], &[]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(summary.archived, 1);
    assert_eq!(ops.calls(), vec!["archive:a"]);
    assert_eq!(summary.skipped.len(), 1);
    assert_eq!(summary.skipped[0].session_id, "b");
    assert_eq!(summary.skipped[0].action, SkipAction::Archive);
}

#[tokio::test]
async fn should_report_the_plan_reason_for_a_session_that_became_busy() {
    let ops = FakeOps {
        merged_ids: vec!["a".into()],
        running: vec!["a".into()],
        ..Default::default()
    };

    let summary = run(
        &ops,
        &[session("a")],
        false,
        ids(&["a"], &[]),
        Trigger::Manual,
    )
    .await;

    assert!(ops.calls().is_empty());
    assert_eq!(summary.skipped[0].reason, SkipReason::Running);
}

#[tokio::test]
async fn should_not_delete_on_a_scheduled_run_until_the_user_has_listed_them() {
    let ops = FakeOps::default();
    let sessions = [cleanup_archived("d1"), cleanup_archived("d2")];

    let summary = run(
        &ops,
        &sessions,
        false,
        ids(&[], &["d1", "d2"]),
        Trigger::Schedule,
    )
    .await;

    assert!(ops.calls().is_empty());
    assert_eq!(summary.ready_to_delete, 2);
    assert_eq!(summary.deleted, 0);
}

#[tokio::test]
async fn should_delete_on_a_scheduled_run_once_the_delete_list_was_opened() {
    let ops = FakeOps::default();

    let summary = run(
        &ops,
        &[cleanup_archived("d1")],
        true,
        ids(&[], &["d1"]),
        Trigger::Schedule,
    )
    .await;

    assert_eq!(ops.calls(), vec!["delete:d1"]);
    assert_eq!(summary.deleted, 1);
    assert_eq!(summary.ready_to_delete, 0);
}

#[tokio::test]
async fn should_delete_the_given_ids_on_a_manual_run() {
    let ops = FakeOps::default();
    let sessions = [
        cleanup_archived("d1"),
        cleanup_archived("d2"),
        session("keep"),
    ];

    let summary = run(
        &ops,
        &sessions,
        false,
        ids(&[], &["d1", "d2", "keep"]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(ops.calls(), vec!["delete:d1", "delete:d2"]);
    assert_eq!(summary.deleted, 2);
    assert_eq!(summary.skipped[0].session_id, "keep");
}

#[tokio::test]
async fn should_report_a_refused_delete_once_and_not_retry_it() {
    let mut ops = FakeOps::default();
    ops.errors
        .insert("held".into(), ("worktree-held", "A program holds it."));
    ops.errors
        .insert("broken".into(), ("git-failed", "git said no"));
    let sessions = [
        cleanup_archived("held"),
        cleanup_archived("broken"),
        cleanup_archived("ok"),
    ];

    let summary = run(
        &ops,
        &sessions,
        true,
        ids(&[], &["held", "held", "broken", "ok"]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(
        ops.calls(),
        vec!["delete:held", "delete:broken", "delete:ok"]
    );
    assert_eq!(summary.deleted, 1);
    assert_eq!(summary.skipped.len(), 1);
    assert_eq!(summary.skipped[0].reason, SkipReason::Holder);
    assert_eq!(summary.failed.len(), 1);
    assert_eq!(summary.failed[0].session_id, "broken");
    assert_eq!(summary.failed[0].message, "git said no");
}

#[tokio::test]
async fn should_leave_freed_bytes_null_when_no_folder_could_be_measured() {
    let ops = FakeOps::default();

    let summary = run(
        &ops,
        &[cleanup_archived("d1")],
        true,
        ids(&[], &["d1"]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(summary.deleted, 1);
    assert_eq!(summary.freed_bytes, None);
}

#[tokio::test]
async fn should_sum_the_measured_sizes_of_deleted_sessions_only() {
    let mut ops = FakeOps::default();
    ops.sizes.insert("d1".into(), 1000);
    ops.sizes.insert("d2".into(), 500);
    ops.sizes.insert("held".into(), 9999);
    ops.errors
        .insert("held".into(), ("worktree-held", "A program holds it."));
    let sessions = [
        cleanup_archived("d1"),
        cleanup_archived("d2"),
        cleanup_archived("held"),
    ];

    let summary = run(
        &ops,
        &sessions,
        true,
        ids(&[], &["d1", "d2", "held"]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(summary.freed_bytes, Some(1500));
}

#[tokio::test]
async fn should_return_an_empty_summary_when_nothing_is_asked_for() {
    let ops = FakeOps::default();

    let summary = run(
        &ops,
        &[session("a")],
        true,
        ids(&[], &[]),
        Trigger::Schedule,
    )
    .await;

    assert_eq!(
        summary,
        CleanupSummary::empty(Trigger::Schedule, NOW_ISO.into())
    );
    assert!(!summary.did_something());
}

#[test]
fn should_serialize_the_summary_with_the_contract_field_names() {
    let mut summary = CleanupSummary::empty(Trigger::Manual, NOW_ISO.into());
    summary.ready_to_delete = 3;

    let value = serde_json::to_value(&summary).unwrap();

    assert_eq!(value["trigger"], "manual");
    assert_eq!(value["readyToDelete"], 3);
    assert!(value["freedBytes"].is_null());
    assert_eq!(value["finishedAt"], NOW_ISO);
}

#[tokio::test]
async fn should_skip_a_delete_that_became_blocked_after_the_plan() {
    let mut ops = FakeOps::default();
    ops.late_blockers
        .insert("d1".into(), SkipReason::Uncommitted);
    let sessions = [cleanup_archived("d1"), cleanup_archived("d2")];

    let summary = run(
        &ops,
        &sessions,
        true,
        ids(&[], &["d1", "d2"]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(ops.calls(), vec!["delete:d2"]);
    assert_eq!(summary.deleted, 1);
    assert_eq!(summary.skipped.len(), 1);
    assert_eq!(summary.skipped[0].session_id, "d1");
    assert_eq!(summary.skipped[0].action, SkipAction::Delete);
    assert_eq!(summary.skipped[0].reason, SkipReason::Uncommitted);
}

#[tokio::test]
async fn should_skip_not_fail_a_delete_the_core_refuses_for_work_that_landed_late() {
    let mut ops = FakeOps::default();
    ops.errors.insert(
        "late".into(),
        (
            crate::ipc::sessions_lifecycle::delete_pending::CONFIRM_REQUIRED,
            "This worktree now holds more than you confirmed losing.",
        ),
    );

    let summary = run(
        &ops,
        &[cleanup_archived("late")],
        true,
        ids(&[], &["late"]),
        Trigger::Manual,
    )
    .await;

    assert_eq!(summary.deleted, 0);
    assert!(summary.failed.is_empty());
    assert_eq!(summary.skipped.len(), 1);
    assert_eq!(summary.skipped[0].action, SkipAction::Delete);
    assert_eq!(summary.skipped[0].reason, SkipReason::Uncommitted);
}

#[tokio::test]
async fn should_count_the_ready_sessions_past_the_delete_cap_as_ready_to_delete() {
    let ops = FakeOps::default();
    let all: Vec<Session> = (0..DELETE_CAP + 3)
        .map(|n| cleanup_archived(&format!("d{n:02}")))
        .collect();
    let named: Vec<String> = all.iter().take(DELETE_CAP).map(|s| s.id.clone()).collect();
    let named: Vec<&str> = named.iter().map(String::as_str).collect();

    let summary = run(&ops, &all, false, ids(&[], &named), Trigger::Schedule).await;

    assert!(ops.calls().is_empty());
    assert_eq!(summary.ready_to_delete as usize, DELETE_CAP + 3);
}

#[tokio::test]
async fn should_cut_a_long_error_message_in_the_failed_row() {
    let mut ops = FakeOps::default();
    ops.errors
        .insert("broken".into(), ("git-failed", LONG_MESSAGE));

    let summary = run(
        &ops,
        &[cleanup_archived("broken")],
        true,
        ids(&[], &["broken"]),
        Trigger::Manual,
    )
    .await;

    let message = &summary.failed[0].message;
    assert_eq!(message.chars().count(), MAX_ERROR_CHARS + 3);
    assert!(message.ends_with("..."));
}

const LONG_MESSAGE: &str = concat!(
    "error: the removal ended badly and git wrote a great deal about it, ",
    "error: the removal ended badly and git wrote a great deal about it, ",
    "error: the removal ended badly and git wrote a great deal about it, ",
    "error: the removal ended badly and git wrote a great deal about it, ",
    "error: the removal ended badly and git wrote a great deal about it, ",
    "error: the removal ended badly and git wrote a great deal about it, "
);

#[tokio::test]
async fn should_stop_waiting_for_a_removal_that_outlasts_its_bound() {
    let _held = crate::ipc::sessions_lifecycle::delete_in_flight::claim("wait-stuck")
        .expect("not in flight");

    let finished = wait_until_removed("wait-stuck", Duration::from_millis(250)).await;

    assert!(!finished);
}

#[tokio::test]
async fn should_stop_waiting_once_the_removal_ended() {
    assert!(wait_until_removed("wait-none", Duration::from_millis(250)).await);

    let held = crate::ipc::sessions_lifecycle::delete_in_flight::claim("wait-ends")
        .expect("not in flight");
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        drop(held);
    });

    assert!(wait_until_removed("wait-ends", Duration::from_secs(5)).await);
}
