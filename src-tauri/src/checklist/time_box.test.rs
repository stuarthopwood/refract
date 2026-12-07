use super::*;
use crate::checklist::model::Alarm;
use crate::checklist::test_support::item;
use serde_json::Value;

const FIXTURE: &str = include_str!("fixtures/time-box.json");

fn ms(text: &str) -> i64 {
    parse_iso_ms(text).unwrap()
}

fn built(spec: &Value) -> ChecklistItem {
    let mut it = item("i1");
    it.status = serde_json::from_value(spec["status"].clone()).unwrap();
    it.time_box = spec
        .get("timeBox")
        .map(|b| serde_json::from_value(b.clone()).unwrap());
    it.alarm = spec
        .get("alarm")
        .map(|a| serde_json::from_value::<Alarm>(a.clone()).unwrap());
    it.started_at = spec["startedAt"].as_str().map(str::to_string);
    it.completed_at = spec["completedAt"].as_str().map(str::to_string);
    it
}

#[test]
fn every_golden_case_agrees_with_the_typescript_mirror() {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    for case in fixture["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let it = built(&case["item"]);
        let now = ms(case["now"].as_str().unwrap());
        let expect = &case["expect"];
        let instant = |key: &str| expect[key].as_str().map(ms);
        assert_eq!(due_at(&it), instant("dueAt"), "{name}: dueAt");
        assert_eq!(warn_at(&it), instant("warnAt"), "{name}: warnAt");
        assert_eq!(
            state(&it, now).as_str(),
            expect["state"].as_str().unwrap(),
            "{name}: state"
        );
        assert_eq!(
            time_taken_seconds(&it),
            expect["timeTakenSeconds"].as_i64(),
            "{name}: timeTakenSeconds"
        );
    }
}

#[test]
fn trigger_instants_give_a_window_start_then_its_end() {
    let mut it = item("i1");
    it.time_box = Some(TimeBox::Window {
        start: "2026-12-04T11:00:00Z".into(),
        end: "2026-12-04T12:00:00Z".into(),
    });
    assert_eq!(
        trigger_instants(&it),
        [ms("2026-12-04T11:00:00Z"), ms("2026-12-04T12:00:00Z")]
    );
}

#[test]
fn trigger_instants_of_a_duration_wait_for_the_step_to_start() {
    let mut it = item("i1");
    it.time_box = Some(TimeBox::Duration { minutes: 10 });
    assert!(trigger_instants(&it).is_empty());
    it.status = ItemStatus::InProgress;
    it.started_at = Some("2026-12-04T10:00:00Z".into());
    assert_eq!(trigger_instants(&it), [ms("2026-12-04T10:10:00Z")]);
}

#[test]
fn iso_uses_the_created_at_format() {
    assert_eq!(iso(ms("2026-12-04T10:15:00Z")), "2026-12-04T10:15:00.000Z");
}
