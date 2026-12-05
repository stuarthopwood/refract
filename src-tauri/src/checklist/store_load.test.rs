use super::*;
use crate::checklist::model::{Alarm, TimeBox};

const FIXTURE: &str = include_str!("fixtures/checklist-v1.json");
const FIXTURE_V2: &str = include_str!("fixtures/checklist-v2.json");
const FIXTURE_V3: &str = include_str!("fixtures/checklist-v3.json");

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
async fn version_four_refused_file_untouched() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    let newer = br#"{"version": 4, "somethingNew": true}"#;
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
    let mut saved: ChecklistFile = serde_json::from_str(FIXTURE_V2).unwrap();
    assert_eq!(saved.version, 2);
    std::fs::write(&file, serde_json::to_vec_pretty(&saved).unwrap()).unwrap();
    saved.version = FILE_VERSION;
    repair_after_load(&mut saved);

    assert_eq!(load(&file).await.unwrap(), saved);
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
    let saved: ChecklistFile = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!(saved.version, 1);
    std::fs::write(&file, serde_json::to_vec_pretty(&saved).unwrap()).unwrap();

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
    assert_eq!(reserialized["version"], 3);
    assert_eq!(
        ChecklistFile {
            version: 1,
            ..loaded
        },
        saved
    );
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
async fn version_two_file_loads_with_no_time_box_and_is_saved_as_three() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("s1.json");
    std::fs::write(&file, FIXTURE_V2).unwrap();

    let loaded = load(&file).await.unwrap();

    assert_eq!(loaded.version, 3);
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
    assert_eq!(saved["version"], 3);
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
