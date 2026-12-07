use serde_json::{json, Value};

use super::super::SettingsStore;
use super::ChecklistView;

async fn open(initial: Option<Value>) -> SettingsStore {
    let dir = crate::test_scratch::path(format!("refract-checklist-view-{}", uuid::Uuid::new_v4()));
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
async fn defaults_to_todo_when_absent() {
    assert_eq!(open(None).await.get().checklist_view, ChecklistView::Todo);
}

#[tokio::test]
async fn round_trips_through_disk() {
    let mut store = open(None).await;
    for view in [
        ChecklistView::All,
        ChecklistView::Mine,
        ChecklistView::Graph,
        ChecklistView::Todo,
    ] {
        let saved = store.set_checklist_view(view).await.unwrap();
        assert_eq!(saved.checklist_view, view);
        assert_eq!(
            serde_json::to_value(&saved).unwrap()["checklistView"],
            json!(match view {
                ChecklistView::Todo => "todo",
                ChecklistView::Mine => "mine",
                ChecklistView::All => "all",
                ChecklistView::Graph => "graph",
            })
        );
    }
}

#[tokio::test]
async fn a_malformed_stored_value_resets_to_todo() {
    for bad in [json!("everything"), json!(3), json!(null), json!(["all"])] {
        let store = open(Some(json!({ "checklistView": bad }))).await;
        assert_eq!(store.get().checklist_view, ChecklistView::Todo);
    }
}

#[tokio::test]
async fn a_stored_graph_survives_reopen_and_stays_out_of_extra() {
    let store = open(Some(json!({ "checklistView": "graph" }))).await;
    let settings = store.get();
    assert_eq!(settings.checklist_view, ChecklistView::Graph);
    assert!(!settings.extra.contains_key("checklistView"));
}

#[test]
fn parse_str_accepts_only_the_four_views() {
    assert_eq!(ChecklistView::parse_str("mine"), Some(ChecklistView::Mine));
    assert_eq!(
        ChecklistView::parse_str("graph"),
        Some(ChecklistView::Graph)
    );
    assert_eq!(ChecklistView::parse_str("Mine"), None);
    assert_eq!(ChecklistView::parse_str(""), None);
}
