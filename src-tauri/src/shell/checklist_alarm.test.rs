use super::*;

const M: i64 = 60_000;

fn alarm(kind: AlarmKind, due_ms: Option<i64>) -> RaisedAlarm {
    RaisedAlarm {
        session_id: "s1".into(),
        checklist_id: "p1".into(),
        item_id: "i1".into(),
        kind,
        item_text: "Ship the build".into(),
        due_ms,
    }
}

#[test]
fn a_warning_body_names_the_step_and_the_minutes_left() {
    let body = body(&alarm(AlarmKind::Warning, Some(100 * M)), 95 * M);
    assert_eq!(body, "Ship the build\n5 min left");
}

#[test]
fn a_warning_a_few_seconds_late_never_reads_zero_minutes() {
    let body = body(&alarm(AlarmKind::Warning, Some(100 * M)), 100 * M - 20_000);
    assert_eq!(body, "Ship the build\n1 min left");
}

#[test]
fn a_due_body_says_time_is_up() {
    let body = body(&alarm(AlarmKind::Due, Some(100 * M)), 100 * M);
    assert_eq!(body, "Ship the build\nTime is up");
}

#[test]
fn the_os_notification_is_skipped_only_while_the_window_has_focus() {
    assert!(!should_notify(true));
    assert!(should_notify(false));
}

#[test]
fn the_toast_payload_carries_the_step_its_kind_and_the_due_instant() {
    let payload = payload(&alarm(AlarmKind::Warning, Some(100 * M)));
    assert_eq!(payload["kind"], "warning");
    assert_eq!(payload["itemId"], "i1");
    assert_eq!(payload["text"], "Ship the build");
    assert_eq!(payload["dueAt"], iso(100 * M));
}
