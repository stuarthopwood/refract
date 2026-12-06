use super::*;

use crate::store::session_kind::SessionKind;

const NOW: &str = "2026-02-10T12:00:00.000Z";

fn session(last_activity_at: &str) -> Session {
    Session {
        id: "s1".to_string(),
        kind: SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: "s1".to_string(),
        branch: Some("feat/s1".to_string()),
        base_branch: Some("main".to_string()),
        worktree_path: Some("C:/worktrees/s1".to_string()),
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-01-01T00:00:00.000Z".to_string(),
        last_activity_at: last_activity_at.to_string(),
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

fn archived_by_cleanup(archived_at: &str) -> Session {
    let mut s = session("2026-01-01T00:00:00.000Z");
    s.archived_at = Some(archived_at.to_string());
    s.archived_by = Some(ARCHIVED_BY_CLEANUP.to_string());
    s
}

fn now_ms() -> i64 {
    parse_iso_ms(NOW).unwrap()
}

#[test]
fn should_not_archive_the_day_before_the_period_ends() {
    let s = session("2026-01-01T00:00:00.000Z");
    assert!(!archive_due(
        &s,
        "2026-02-03T12:00:01.000Z",
        now_ms(),
        Some(7)
    ));
}

#[test]
fn should_archive_exactly_when_the_period_ends() {
    let s = session("2026-01-01T00:00:00.000Z");
    assert!(archive_due(
        &s,
        "2026-02-03T12:00:00.000Z",
        now_ms(),
        Some(7)
    ));
}

#[test]
fn should_archive_after_the_period_ends() {
    let s = session("2026-01-01T00:00:00.000Z");
    assert!(archive_due(
        &s,
        "2026-01-20T00:00:00.000Z",
        now_ms(),
        Some(7)
    ));
}

#[test]
fn should_count_from_the_last_activity_when_it_is_later_than_the_merge() {
    let s = session("2026-02-08T00:00:00.000Z");
    assert!(!archive_due(
        &s,
        "2026-01-01T00:00:00.000Z",
        now_ms(),
        Some(7)
    ));
    assert!(!archive_window_open(&s, now_ms(), Some(7)));
}

#[test]
fn should_count_from_the_merge_when_it_is_later_than_the_last_activity() {
    let s = session("2026-01-01T00:00:00.000Z");
    assert!(!archive_due(
        &s,
        "2026-02-09T00:00:00.000Z",
        now_ms(),
        Some(7)
    ));
    assert!(archive_window_open(&s, now_ms(), Some(7)));
}

#[test]
fn should_never_archive_an_already_archived_session() {
    let mut s = session("2026-01-01T00:00:00.000Z");
    s.archived_at = Some("2026-01-05T00:00:00.000Z".to_string());
    assert!(!archive_due(
        &s,
        "2026-01-02T00:00:00.000Z",
        now_ms(),
        Some(7)
    ));
    assert!(!archive_window_open(&s, now_ms(), Some(7)));
}

#[test]
fn should_never_archive_when_the_period_is_never() {
    let s = session("2026-01-01T00:00:00.000Z");
    assert!(!archive_due(&s, "2026-01-02T00:00:00.000Z", now_ms(), None));
    assert!(!archive_window_open(&s, now_ms(), None));
}

#[test]
fn should_not_archive_on_a_date_that_does_not_parse() {
    let broken = session("not a date");
    assert!(!archive_due(
        &broken,
        "2026-01-02T00:00:00.000Z",
        now_ms(),
        Some(7)
    ));
    let s = session("2026-01-01T00:00:00.000Z");
    assert!(!archive_due(&s, "garbage", now_ms(), Some(7)));
}

#[test]
fn should_not_delete_the_day_before_the_period_ends() {
    let s = archived_by_cleanup("2026-02-03T12:00:01.000Z");
    assert!(!delete_due(&s, now_ms(), Some(7)));
}

#[test]
fn should_delete_exactly_when_the_period_ends() {
    let s = archived_by_cleanup("2026-02-03T12:00:00.000Z");
    assert!(delete_due(&s, now_ms(), Some(7)));
}

#[test]
fn should_delete_after_the_period_ends() {
    let s = archived_by_cleanup("2026-01-01T00:00:00.000Z");
    assert!(delete_due(&s, now_ms(), Some(7)));
}

#[test]
fn should_never_delete_a_hand_archived_session() {
    let mut s = archived_by_cleanup("2026-01-01T00:00:00.000Z");
    s.archived_by = None;
    assert!(!delete_due(&s, now_ms(), Some(7)));
}

#[test]
fn should_never_delete_an_unarchived_session() {
    let mut s = archived_by_cleanup("2026-01-01T00:00:00.000Z");
    s.archived_at = None;
    assert!(!delete_due(&s, now_ms(), Some(7)));
}

#[test]
fn should_never_delete_when_the_period_is_never() {
    let s = archived_by_cleanup("2026-01-01T00:00:00.000Z");
    assert!(!delete_due(&s, now_ms(), None));
}

#[test]
fn should_not_delete_when_the_archive_date_does_not_parse() {
    assert!(!delete_due(&archived_by_cleanup("soon"), now_ms(), Some(7)));
}

#[test]
fn should_serialise_skip_reasons_as_the_wire_strings() {
    let wire: Vec<String> = [
        SkipReason::Personal,
        SkipReason::Deleting,
        SkipReason::Running,
        SkipReason::NeedsYou,
        SkipReason::OpenInPane,
        SkipReason::HasChildren,
        SkipReason::PrUnavailable,
        SkipReason::Uncommitted,
        SkipReason::Unpushed,
        SkipReason::Holder,
        SkipReason::Failed,
    ]
    .iter()
    .map(|r| {
        serde_json::to_value(r)
            .unwrap()
            .as_str()
            .unwrap()
            .to_string()
    })
    .collect();
    assert_eq!(
        wire,
        [
            "personal",
            "deleting",
            "running",
            "needs-you",
            "open-in-pane",
            "has-children",
            "pr-unavailable",
            "uncommitted",
            "unpushed",
            "holder",
            "failed"
        ]
    );
}
