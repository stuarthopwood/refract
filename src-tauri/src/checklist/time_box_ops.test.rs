use serde_json::json;

use super::*;

fn refused_box(value: serde_json::Value) {
    assert_eq!(
        validate_time_box(&value),
        Err(ChecklistError::field(ErrorCode::InvalidTimeBox, "timeBox")),
        "{value}"
    );
}

fn refused_alarm(value: serde_json::Value) {
    assert_eq!(
        validate_alarm(&value),
        Err(ChecklistError::field(ErrorCode::InvalidAlarm, "alarm")),
        "{value}"
    );
}

#[test]
fn a_duration_takes_a_whole_number_of_minutes_from_one_to_the_cap() {
    let ok =
        |minutes: u32| validate_time_box(&json!({"kind": "duration", "minutes": minutes})).unwrap();
    assert_eq!(ok(1), Some(TimeBox::Duration { minutes: 1 }));
    assert_eq!(ok(10080), Some(TimeBox::Duration { minutes: 10080 }));
    refused_box(json!({"kind": "duration", "minutes": 0}));
    refused_box(json!({"kind": "duration", "minutes": 10081}));
    refused_box(json!({"kind": "duration", "minutes": -5}));
    refused_box(json!({"kind": "duration", "minutes": 1.5}));
    refused_box(json!({"kind": "duration", "minutes": "15"}));
    refused_box(json!({"kind": "duration"}));
}

#[test]
fn an_instant_must_parse_and_is_stored_in_the_created_at_format() {
    assert_eq!(
        validate_time_box(&json!({"kind": "due", "at": "2026-12-04T10:15:00+01:00"})).unwrap(),
        Some(TimeBox::Due {
            at: "2026-12-04T09:15:00.000Z".into()
        })
    );
    refused_box(json!({"kind": "due", "at": "tomorrow"}));
    refused_box(json!({"kind": "due", "at": 1764843300}));
    refused_box(json!({"kind": "due"}));
}

#[test]
fn a_window_must_end_after_it_starts() {
    let window = |start: &str, end: &str| json!({"kind": "window", "start": start, "end": end});
    assert_eq!(
        validate_time_box(&window("2026-12-04T10:00:00Z", "2026-12-04T10:00:00.001Z")).unwrap(),
        Some(TimeBox::Window {
            start: "2026-12-04T10:00:00.000Z".into(),
            end: "2026-12-04T10:00:00.001Z".into(),
        })
    );
    refused_box(window("2026-12-04T10:00:00Z", "2026-12-04T10:00:00Z"));
    refused_box(window("2026-12-04T11:00:00Z", "2026-12-04T10:00:00Z"));
    refused_box(window("2026-12-04T10:00:00Z", "later"));
    refused_box(json!({"kind": "window", "start": "2026-12-04T10:00:00Z"}));
}

#[test]
fn kind_none_clears_and_anything_else_is_refused() {
    assert_eq!(validate_time_box(&json!({"kind": "none"})).unwrap(), None);
    refused_box(json!({"kind": "none", "minutes": 5}));
    refused_box(json!({"kind": "countdown", "minutes": 5}));
    refused_box(json!({"minutes": 5}));
    refused_box(json!("duration"));
    refused_box(json!(null));
    refused_box(json!({"kind": "duration", "minutes": 5, "extra": true}));
}

#[test]
fn an_alarm_without_warn_minutes_stores_the_default_of_five() {
    assert_eq!(
        validate_alarm(&json!({"on": true})).unwrap(),
        Some(Alarm {
            on: true,
            warn_minutes: Some(5)
        })
    );
}

#[test]
fn warn_minutes_runs_from_zero_to_the_cap() {
    let warn = |minutes: u32| {
        validate_alarm(&json!({"on": false, "warnMinutes": minutes}))
            .unwrap()
            .unwrap()
            .warn_minutes
    };
    assert_eq!(warn(0), Some(0));
    assert_eq!(warn(1440), Some(1440));
    refused_alarm(json!({"on": true, "warnMinutes": 1441}));
    refused_alarm(json!({"on": true, "warnMinutes": -1}));
    refused_alarm(json!({"on": true, "warnMinutes": 2.5}));
    refused_alarm(json!({"on": true, "warnMinutes": "5"}));
}

#[test]
fn an_alarm_needs_a_boolean_on_and_no_other_keys() {
    refused_alarm(json!({}));
    refused_alarm(json!({"warnMinutes": 5}));
    refused_alarm(json!({"on": "yes"}));
    refused_alarm(json!({"on": true, "loud": true}));
    refused_alarm(json!(true));
}

#[test]
fn kind_none_clears_the_alarm() {
    assert_eq!(validate_alarm(&json!({"kind": "none"})).unwrap(), None);
    refused_alarm(json!({"kind": "none", "on": true}));
    refused_alarm(json!({"kind": "bell", "on": true}));
}
