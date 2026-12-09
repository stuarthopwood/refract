// FR-001 (#2670): `autoHandoff` defaults to on, and anything that is not a boolean loads as on.
use serde_json::{json, Value};

use crate::store::settings::SettingsStore;

async fn open(value: Option<Value>) -> (SettingsStore, std::path::PathBuf) {
    let dir = crate::test_scratch::path(format!("refract-auto-handoff-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut file = json!({ "version": 1, "approvalMode": "ask", "theme": "dark" });
    if let Some(value) = value {
        file["autoHandoff"] = value;
    }
    tokio::fs::write(
        dir.join("settings.json"),
        serde_json::to_vec(&file).unwrap(),
    )
    .await
    .unwrap();
    (SettingsStore::open(&dir).await.unwrap(), dir)
}

#[tokio::test]
async fn a_missing_key_and_a_fresh_store_load_as_on() {
    assert!(open(None).await.0.get().auto_handoff);
    let dir = crate::test_scratch::path(format!("refract-auto-handoff-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    assert!(SettingsStore::open(&dir).await.unwrap().get().auto_handoff);
}

#[tokio::test]
async fn a_non_boolean_value_loads_as_on_not_off() {
    for bad in [
        json!("false"),
        json!(0),
        json!(null),
        json!([false]),
        json!({}),
    ] {
        assert!(open(Some(bad.clone())).await.0.get().auto_handoff, "{bad}");
    }
}

#[tokio::test]
async fn an_explicit_false_loads_as_off() {
    assert!(!open(Some(json!(false))).await.0.get().auto_handoff);
}

#[tokio::test]
async fn setting_it_persists_across_a_reopen_in_both_directions() {
    let (mut store, dir) = open(None).await;
    let saved = store.set_auto_handoff(false).await.unwrap();
    assert!(!saved.auto_handoff);
    assert!(!SettingsStore::open(&dir).await.unwrap().get().auto_handoff);

    store.set_auto_handoff(true).await.unwrap();
    assert!(SettingsStore::open(&dir).await.unwrap().get().auto_handoff);
}

#[tokio::test]
async fn the_row_the_renderer_receives_carries_the_camel_case_key() {
    let (store, _) = open(Some(json!(false))).await;
    let row = serde_json::to_value(store.get()).unwrap();
    assert_eq!(row["autoHandoff"], json!(false));
}
