use super::*;
use crate::checklist::ids::{take_checklist_id, take_item_id};

const FIXTURE: &str = include_str!("fixtures/checklist-v1.json");

fn pretty(file: &ChecklistFile) -> String {
    format!("{}\n", serde_json::to_string_pretty(file).unwrap())
}

#[test]
fn version_four_fixture_round_trips_byte_equal() {
    let fixture = include_str!("fixtures/checklist-v4.json");
    let mut file: ChecklistFile = serde_json::from_str(fixture).unwrap();
    // `waitingOn` is derived, never read from disk, so it is recomputed before the comparison.
    crate::checklist::dependencies::refresh_file_waiting(&mut file);
    // A version 4 file reads as written; only a save stamps the current version.
    assert_eq!(file.version, 4);
    assert_eq!(file.timers.len(), 1);
    assert_eq!(file.active.as_ref().unwrap().readers.len(), 2);
    assert_eq!(pretty(&file), fixture.replace("\r\n", "\n"));
}

#[test]
fn ids_never_reused_after_remove() {
    let mut file = ChecklistFile::empty();
    assert_eq!(take_checklist_id(&mut file), "p1");
    assert_eq!(take_checklist_id(&mut file), "p2");
    let mut list = Checklist::empty("p2".into(), "t".into(), "now".into());
    let ids: Vec<String> = (0..3).map(|_| take_item_id(&mut list)).collect();
    assert_eq!(ids, ["i1", "i2", "i3"]);
    // `list.items` stays empty, as after removing every item: the next id still follows the counter.
    assert_eq!(take_item_id(&mut list), "i4");
}

#[test]
fn counters_persisted_not_derived() {
    let mut file: ChecklistFile = serde_json::from_str(FIXTURE).unwrap();
    let active = file.active.as_mut().unwrap();
    // The fixture's highest live item is i5; i6 was removed, so a derived counter would say i6.
    assert_eq!(active.items.last().unwrap().id, "i5");
    assert_eq!(take_item_id(active), "i7");
    assert_eq!(take_checklist_id(&mut file), "p3");
    let reloaded: ChecklistFile = serde_json::from_str(&pretty(&file)).unwrap();
    assert_eq!(reloaded.next_checklist_seq, 4);
    assert_eq!(reloaded.active.unwrap().next_item_seq, 8);
}

#[test]
fn a_new_reader_starts_at_the_current_rev_and_an_existing_one_is_kept() {
    let mut list = Checklist::empty("p1".into(), "t".into(), "now".into());
    list.rev = 7;
    list.cursor_mut("old").seen_rev = 2;

    list.ensure_reader("new");
    list.ensure_reader("old");

    assert_eq!(list.cursor("new").seen_rev, 7);
    assert_eq!(list.cursor("new").issued_seen_rev, 7);
    assert_eq!(list.cursor("old").seen_rev, 2);
}

#[test]
fn a_migrated_reader_keeps_its_old_cursor_when_it_next_reads() {
    let mut file: ChecklistFile = serde_json::from_str(FIXTURE).unwrap();
    let list = file.active.as_mut().unwrap();
    list.rev = 9;
    list.seed_legacy_reader("owner");
    let migrated = list.cursor("owner");

    list.ensure_reader("owner");

    assert_eq!(list.cursor("owner"), migrated);
    assert_eq!(migrated.seen_rev, 7);
}

fn wire<T: serde::Serialize>(values: &[T]) -> Vec<String> {
    values
        .iter()
        .map(|v| {
            serde_json::to_value(v)
                .unwrap()
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect()
}

#[test]
fn status_and_owner_sets_exact() {
    assert_eq!(
        wire(&ItemStatus::ALL),
        ["upcoming", "next", "in_progress", "blocked", "complete"]
    );
    assert_eq!(wire(&ItemOwner::ALL), ["agent", "human", "either"]);
    assert!(serde_json::from_str::<ItemStatus>("\"done\"").is_err());
    assert!(serde_json::from_str::<ItemOwner>("\"nobody\"").is_err());
}

#[test]
fn version_five_fixture_round_trips_byte_equal() {
    let fixture = include_str!("fixtures/checklist-v5.json");
    let mut file: ChecklistFile = serde_json::from_str(fixture).unwrap();
    crate::checklist::dependencies::refresh_file_waiting(&mut file);
    assert_eq!(file.version, FILE_VERSION);
    assert_eq!(pretty(&file), fixture.replace("\r\n", "\n"));
}

#[test]
fn auto_run_fields_use_camel_case_names() {
    let run = AutoRun {
        when: AutoRunWhen::WindowStart,
        at: None,
    };
    assert_eq!(
        serde_json::to_value(&run).unwrap(),
        serde_json::json!({ "when": "windowStart" })
    );
    let at = AutoRun {
        when: AutoRunWhen::At,
        at: Some("2026-12-06T14:00:00.000Z".into()),
    };
    let wire = serde_json::to_value(&at).unwrap();
    assert_eq!(wire["when"], "at");
    assert_eq!(serde_json::from_value::<AutoRun>(wire).unwrap(), at);

    let entry = TimerEntry {
        checklist_id: "p1".into(),
        item_id: "i1".into(),
        warned_at: None,
        due_fired_at: None,
        snoozed_until: None,
        run_fired_at: Some("a".into()),
        run_missed_at: Some("b".into()),
    };
    let wire = serde_json::to_value(&entry).unwrap();
    assert_eq!(wire["runFiredAt"], "a");
    assert_eq!(wire["runMissedAt"], "b");
    assert!(wire.get("warnedAt").is_none());
    assert_eq!(serde_json::from_value::<TimerEntry>(wire).unwrap(), entry);
}

#[test]
fn trigger_wire_names_and_default() {
    assert_eq!(
        wire(&[Trigger::Scheduled, Trigger::RunNow]),
        ["scheduled", "runNow"]
    );
    assert_eq!(Trigger::RunNow.as_str(), "runNow");
    assert!(serde_json::from_str::<Trigger>("\"timer\"").is_err());
    let old = serde_json::json!({
        "checklistId": "p1", "itemId": "i1", "rev": 1, "action": "complete", "textHash": "h"
    });
    let record: SendRecord = serde_json::from_value(old).unwrap();
    assert_eq!(record.trigger, None);
    assert!(serde_json::to_value(&record)
        .unwrap()
        .get("trigger")
        .is_none());
}
