// Session-readout persistence tests for `store::settings`, hosted beside `set_readout_visibility` to keep `settings.rs` under the size cap.
use super::super::*;

#[tokio::test]
async fn a_stored_todo_progress_readout_is_dropped_and_the_other_readouts_survive() {
    let dir = crate::test_scratch::path(format!("refract-settings-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let stored = json!({
        "version": 1, "approvalMode": "ask", "split": null, "theme": "dark", "watermarkEnabled": true,
        "sessionReadout": { "todo-progress": false, "subagents": false, "current-time": true }
    });
    tokio::fs::write(
        dir.join("settings.json"),
        serde_json::to_vec(&stored).unwrap(),
    )
    .await
    .unwrap();

    let mut store = SettingsStore::open(&dir).await.unwrap();
    let readout = store.get().session_readout.clone();
    assert!(!readout.subagents);
    assert!(readout.current_time);
    assert!(readout.current_work, "an unstored kind keeps its default");
    assert!(store
        .set_readout_visibility("todo-progress", true)
        .await
        .is_ok());

    store
        .set_readout_visibility("changes", false)
        .await
        .unwrap();
    let written: Value =
        serde_json::from_slice(&tokio::fs::read(dir.join("settings.json")).await.unwrap()).unwrap();
    assert!(written["sessionReadout"].get("todo-progress").is_none());
    assert_eq!(written["sessionReadout"]["subagents"], json!(false));
    assert_eq!(written["sessionReadout"]["changes"], json!(false));
}
