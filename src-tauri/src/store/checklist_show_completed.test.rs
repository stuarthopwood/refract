use serde_json::{json, Value};

use super::super::SettingsStore;

async fn open(initial: Option<Value>) -> SettingsStore {
    let dir = crate::test_scratch::path(format!(
        "refract-checklist-show-completed-{}",
        uuid::Uuid::new_v4()
    ));
    tokio::fs::create_dir_all(&dir)
        .await
        .expect("create scratch dir");
    if let Some(json) = initial {
        tokio::fs::write(
            dir.join("settings.json"),
            serde_json::to_vec(&json).unwrap(),
        )
        .await
        .expect("write settings.json");
    }
    SettingsStore::open(&dir).await.expect("open store")
}

#[tokio::test]
async fn defaults_to_false_when_absent() {
    assert!(!open(None).await.get().checklist_show_completed);
}

#[tokio::test]
async fn round_trips_through_disk() {
    let mut store = open(None).await;
    for enabled in [true, false, true] {
        let saved = store.set_checklist_show_completed(enabled).await.unwrap();
        assert_eq!(saved.checklist_show_completed, enabled);
        assert_eq!(
            serde_json::to_value(&saved).unwrap()["checklistShowCompleted"],
            json!(enabled)
        );
    }
}

#[tokio::test]
async fn a_malformed_stored_value_resets_to_false() {
    for bad in [json!("yes"), json!(1), json!(null), json!([true])] {
        let store = open(Some(json!({ "checklistShowCompleted": bad }))).await;
        assert!(!store.get().checklist_show_completed);
    }
}

#[tokio::test]
async fn a_stored_true_survives_reopen_and_stays_out_of_extra() {
    let store = open(Some(json!({ "checklistShowCompleted": true }))).await;
    let settings = store.get();
    assert!(settings.checklist_show_completed);
    assert!(!settings.extra.contains_key("checklistShowCompleted"));
}
