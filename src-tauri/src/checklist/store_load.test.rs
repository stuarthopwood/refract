use super::*;
use crate::checklist::agent_ops::apply_agent;
use crate::checklist::auto_run::{plan_run, states, AutoRunState, RunPlan};
use crate::checklist::model::{Alarm, AutoRun, AutoRunWhen, ReaderCursor, TimeBox, Trigger};
use crate::checklist::store::{ChecklistStore, LiveSession};
use crate::checklist::test_support::{checklist, item, op, READER};
use crate::checklist::time_box::iso;
use crate::checklist::timers::{find_entry, stamp_run_fired};

const FIXTURE: &str = include_str!("fixtures/checklist-v1.json");
const FIXTURE_V2: &str = include_str!("fixtures/checklist-v2.json");
const FIXTURE_V3: &str = include_str!("fixtures/checklist-v3.json");
const FIXTURE_V4: &str = include_str!("fixtures/checklist-v4.json");
const FIXTURE_V5: &str = include_str!("fixtures/checklist-v5.json");

/// What a load makes of a pre-tree file: its own Session reads the active list, archives are unread.
fn as_loaded(mut file: ChecklistFile, owner: &str) -> ChecklistFile {
    file.version = FILE_VERSION;
    if let Some(list) = file.active.as_mut() {
        list.seed_legacy_reader(owner);
    }
    file.archived
        .iter_mut()
        .for_each(Checklist::drop_legacy_cursors);
    repair_after_load(&mut file);
    file
}

fn names(dir: &Path) -> Vec<String> {
    let mut found: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    found.sort();
    found
}

#[tokio::test]
async fn missing_file_is_empty() {
    let dir = tempfile::tempdir().unwrap();
    let loaded = load(&dir.path().join("s1.json")).await.unwrap();
    assert_eq!(loaded, ChecklistFile::empty());
    assert!(names(dir.path()).is_empty());
}

#[tokio::test]
async fn corrupt_file_quarantined_session_works() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, b"{ not json").unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded, ChecklistFile::empty());
    assert!(!file.exists());
    let left = names(dir.path());
    assert_eq!(left.len(), 1);
    assert!(left[0].starts_with("s1.json.corrupt-"));
}

#[tokio::test]
async fn only_newest_three_corrupt_kept() {
    let dir = tempfile::tempdir().unwrap();
    for millis in 1..=5 {
        std::fs::write(dir.path().join(format!("s1.json.corrupt-{millis}")), b"x").unwrap();
    }
    // Another Session's quarantine files are never pruned by this one.
    std::fs::write(dir.path().join("s2.json.corrupt-1"), b"x").unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, b"garbage").unwrap();

    load(&file).await.unwrap();

    let left = names(dir.path());
    assert!(left.contains(&"s2.json.corrupt-1".to_string()));
    assert!(left.contains(&"s1.json.corrupt-5".to_string()));
    assert!(left.contains(&"s1.json.corrupt-4".to_string()));
    assert!(!left.contains(&"s1.json.corrupt-3".to_string()));
    assert_eq!(
        left.iter()
            .filter(|n| n.starts_with("s1.json.corrupt-"))
            .count(),
        3
    );
}

#[tokio::test]
async fn leftover_tmp_deleted() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("s1.json.42.0.tmp"), b"half").unwrap();
    std::fs::write(dir.path().join("s2.json.42.0.tmp"), b"other").unwrap();

    load(&dir.path().join("s1.json")).await.unwrap();

    assert_eq!(names(dir.path()), ["s2.json.42.0.tmp"]);
}

#[tokio::test]
async fn version_six_refused_file_untouched() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    let newer = br#"{"version": 6, "somethingNew": true}"#;
    std::fs::write(&file, newer).unwrap();

    let result = load(&file).await;

    assert!(matches!(result, Err(LoadError::Unsupported)));
    assert_eq!(std::fs::read(&file).unwrap(), newer);
    assert_eq!(names(dir.path()), ["s1.json"]);
}

#[tokio::test]
async fn missing_version_quarantined() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, br#"{"active": null}"#).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded, ChecklistFile::empty());
    assert!(!file.exists());
}

#[tokio::test]
async fn version_two_file_equals_saved_with_waiting_derived() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, FIXTURE_V2).unwrap();
    let raw: ChecklistFile = serde_json::from_str(FIXTURE_V2).unwrap();
    assert_eq!(raw.version, 2);

    assert_eq!(load(&file).await.unwrap(), as_loaded(raw, "s1"));
    assert_eq!(names(dir.path()), ["s1.json"]);
}

/// The same fixture the renderer tests read: `waitingOn` after a load must equal what it holds.
#[tokio::test]
async fn load_derives_the_waiting_on_the_shared_fixture_holds() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, FIXTURE_V2).unwrap();
    let raw: Value = serde_json::from_str(FIXTURE_V2).unwrap();

    let loaded = load(&file).await.unwrap();

    let raw_lists = std::iter::once(&raw["active"]).chain(raw["archived"].as_array().unwrap());
    let lists = loaded.active.iter().chain(loaded.archived.iter());
    let mut checked = 0;
    for (list, raw_list) in lists.zip(raw_lists) {
        for (item, raw_item) in list.items.iter().zip(raw_list["items"].as_array().unwrap()) {
            let expected: Vec<String> = serde_json::from_value(
                raw_item
                    .get("waitingOn")
                    .cloned()
                    .unwrap_or(Value::Array(Vec::new())),
            )
            .unwrap();
            assert_eq!(item.waiting_on, expected, "item {}", item.id);
            checked += 1;
        }
    }
    assert!(checked >= 6);
    assert_eq!(loaded.active.unwrap().items[1].waiting_on, ["i3"]);
}

#[tokio::test]
async fn version_one_file_loads_and_is_upgraded_in_memory() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, FIXTURE).unwrap();
    let raw: ChecklistFile = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!(raw.version, 1);

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded.version, FILE_VERSION);
    let items = loaded
        .active
        .iter()
        .chain(loaded.archived.iter())
        .flat_map(|l| &l.items);
    for item in items {
        assert!(item.depends_on.is_empty(), "item {}", item.id);
        assert!(item.waiting_on.is_empty(), "item {}", item.id);
    }
    let reserialized = serde_json::to_value(&loaded).unwrap();
    assert_eq!(reserialized["version"], 5);
    assert_eq!(loaded, as_loaded(raw, "s1"));
    assert_eq!(names(dir.path()), ["s1.json"]);
}

#[tokio::test]
async fn load_drops_dangling_self_and_duplicate_dependencies() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    let mut saved: ChecklistFile = serde_json::from_str(FIXTURE_V2).unwrap();
    let ids = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    saved.active.as_mut().unwrap().items[3].depends_on = ids(&["i4", "i9", "i1", "i1"]);
    std::fs::write(&file, serde_json::to_vec_pretty(&saved).unwrap()).unwrap();

    let loaded = load(&file).await.unwrap();

    // i1 is complete, so what is kept does not wait.
    let kept = &loaded.active.unwrap().items[3];
    assert_eq!(kept.depends_on, ids(&["i1"]));
    assert!(kept.waiting_on.is_empty());
}

#[tokio::test]
async fn load_keeps_a_cycle_and_both_items_stay_waiting() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    let mut saved: ChecklistFile = serde_json::from_str(FIXTURE_V2).unwrap();
    let items = &mut saved.active.as_mut().unwrap().items;
    items[2].depends_on = vec!["i2".to_string()];
    std::fs::write(&file, serde_json::to_vec_pretty(&saved).unwrap()).unwrap();

    let loaded = load(&file).await.unwrap();

    let items = loaded.active.unwrap().items;
    assert_eq!(items[1].waiting_on, ["i3"]);
    assert_eq!(items[2].waiting_on, ["i2"]);
}

#[tokio::test]
async fn version_two_file_loads_with_no_time_box_and_is_saved_as_five() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, FIXTURE_V2).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded.version, 5);
    assert!(loaded.timers.is_empty());
    let items = loaded.active.iter().flat_map(|l| &l.items);
    for item in items {
        assert!(
            item.time_box.is_none() && item.alarm.is_none(),
            "item {}",
            item.id
        );
        assert!(
            item.started_at.is_none() && item.completed_at.is_none(),
            "item {}",
            item.id
        );
    }
    let saved = serde_json::to_value(&loaded).unwrap();
    assert_eq!(saved["version"], 5);
    assert!(saved.get("timers").is_none());
}

#[tokio::test]
async fn version_three_file_keeps_its_time_boxes_and_timers() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    let raw: ChecklistFile = serde_json::from_str(FIXTURE_V3).unwrap();
    std::fs::write(&file, FIXTURE_V3).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded.timers, raw.timers);
    assert_eq!(loaded.timers.len(), 1);
    let items = &loaded.active.unwrap().items;
    assert_eq!(items[0].time_box, Some(TimeBox::Duration { minutes: 15 }));
    assert_eq!(
        items[1].alarm,
        Some(Alarm {
            on: false,
            warn_minutes: None
        })
    );
    assert_eq!(
        items[0].completed_at.as_deref(),
        Some("2026-11-20T09:14:00Z")
    );
}

#[tokio::test]
async fn version_three_file_seeds_its_sessions_reader_from_the_legacy_cursors() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s7.json");
    std::fs::write(&file, FIXTURE_V3).unwrap();

    let loaded = load(&file).await.unwrap();

    let active = loaded.active.as_ref().unwrap();
    assert_eq!(active.readers.len(), 1);
    assert_eq!(
        active.cursor("s7"),
        ReaderCursor {
            seen_rev: 7,
            issued_seen_rev: 8
        }
    );
    assert!(loaded.archived[0].readers.is_empty());
    let saved = serde_json::to_value(&loaded).unwrap();
    assert!(saved["active"].get("agentSeenRev").is_none());
    assert!(saved["active"].get("issuedSeenRev").is_none());
}

#[tokio::test]
async fn version_four_file_keeps_its_readers_and_assignees_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s7.json");
    std::fs::write(&file, FIXTURE_V4).unwrap();
    let raw: ChecklistFile = serde_json::from_str(FIXTURE_V4).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded, as_loaded(raw, "s7"));
    let active = loaded.active.unwrap();
    assert_eq!(active.readers.len(), 2);
    assert_eq!(active.cursor("s2").seen_rev, 5);
    assert_eq!(active.items[2].assignee.as_deref(), Some("s2"));
    assert_eq!(active.items[3].updated_by_session.as_deref(), Some("s1"));
}

#[tokio::test]
async fn version_four_file_schedules_nothing_and_is_saved_as_five() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s7.json");
    std::fs::write(&file, FIXTURE_V4).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded.version, 5);
    let list = loaded.active.as_ref().unwrap();
    assert!(list.items.iter().all(|i| i.auto_run.is_none()));
    assert!(loaded
        .timers
        .iter()
        .all(|t| t.run_fired_at.is_none() && t.run_missed_at.is_none()));
    // An old send record is a button press.
    assert_eq!(loaded.send_records.len(), 1);
    assert_eq!(loaded.send_records[0].trigger, None);
    let saved = serde_json::to_value(&loaded).unwrap();
    assert_eq!(saved["version"], 5);
    assert!(saved["sendRecords"][0].get("trigger").is_none());
    assert!(saved["active"]["items"][2].get("autoRun").is_none());
}

#[tokio::test]
async fn version_five_file_round_trips_and_a_second_save_is_identical() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s7.json");
    std::fs::write(&file, FIXTURE_V5).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded.version, 5);
    let auto_run = loaded.active.as_ref().unwrap().items[2].auto_run.clone();
    assert_eq!(auto_run.unwrap().when, AutoRunWhen::Due);
    assert_eq!(loaded.send_records[1].trigger, Some(Trigger::Scheduled));
    assert_eq!(
        loaded.timers[1].run_fired_at.as_deref(),
        Some("2026-11-22T17:00:01Z")
    );
    assert_eq!(
        loaded.timers[1].run_missed_at.as_deref(),
        Some("2026-11-22T16:00:00Z")
    );
    let first = serde_json::to_string_pretty(&loaded).unwrap();
    std::fs::write(&file, &first).unwrap();
    let again = load(&file).await.unwrap();
    assert_eq!(serde_json::to_string_pretty(&again).unwrap(), first);
    assert_eq!(again, loaded);
}

#[tokio::test]
async fn an_agent_write_between_a_run_stamp_and_a_restart_keeps_the_stamp() {
    const RUN: i64 = 1_000 * 60_000;
    let dir = tempfile::tempdir().unwrap();
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    let mut step = item("i1");
    step.time_box = Some(TimeBox::Due {
        at: iso(RUN + 60_000),
    });
    step.auto_run = Some(AutoRun {
        when: AutoRunWhen::At,
        at: Some(iso(RUN)),
    });
    let store = ChecklistStore::new(dir.path().to_path_buf());
    store
        .apply(&live, |file| {
            file.active = Some(checklist(vec![step, item("i2")]));
            Ok(())
        })
        .await
        .unwrap();
    store
        .apply(&live, |file| {
            stamp_run_fired(file, "p1", "i1", RUN);
            Ok(())
        })
        .await
        .unwrap();
    // The agent edits another step: its write replaces the list and must leave the timers alone.
    store
        .apply(&live, |file| {
            let list = file.active.as_ref().unwrap();
            let set = serde_json::json!({"op": "setStatus", "id": "i2", "status": "in_progress"});
            let applied = apply_agent(list, READER, list.rev, &[op(set)])?;
            file.active = Some(applied.checklist);
            Ok(())
        })
        .await
        .unwrap();

    let restarted = ChecklistStore::new(dir.path().to_path_buf());
    let (stamp, state, plan) = restarted
        .read(&live, |file| {
            let list = file.active.as_ref().unwrap();
            let entry = find_entry(file, "p1", "i1");
            (
                entry.and_then(|e| e.run_fired_at.clone()),
                states(file, RUN + 1_000),
                plan_run(&list.items[0], entry, RUN + 1_000, true),
            )
        })
        .await
        .unwrap();

    assert_eq!(stamp, Some(iso(RUN)));
    assert_eq!(state, vec![("i1".to_string(), AutoRunState::Ran)]);
    assert_eq!(plan, RunPlan::None);
}
