// `refract_get_session_status` end to end through a real manager and registry (#2018).

use std::sync::Arc;

use serde_json::json;

use super::*;
use crate::session::SessionManager;
use crate::store::registry::{RegistryStore, Repository, Session};

fn session(value: Value) -> Session {
    let mut base = json!({
        "name": "n", "sessionDir": null, "currentConversation": null,
        "lastMessageCount": null, "createdAt": "2026-01-01T00:00:00.000Z",
        "lastActivityAt": "2026-01-01T00:00:00.000Z", "archivedAt": null,
        "parentSessionId": null
    });
    base.as_object_mut()
        .unwrap()
        .extend(value.as_object().unwrap().clone());
    serde_json::from_value(base).unwrap()
}

fn project(id: &str, repo: &str) -> Session {
    session(json!({
        "id": id, "kind": "project", "repositoryId": repo, "branch": id,
        "baseBranch": "main", "worktreePath": format!("C:/worktrees/{id}")
    }))
}

fn personal() -> Session {
    session(json!({
        "id": "pa", "kind": "personal", "repositoryId": null, "branch": null,
        "baseBranch": null, "worktreePath": null
    }))
}

async fn manager_with(rows: Vec<Session>) -> Arc<SessionManager> {
    let dir = crate::test_scratch::path(format!("refract-status-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    let mut store = RegistryStore::open(&dir).await.unwrap();
    for id in ["home", "other"] {
        store
            .add_repository(Repository {
                id: id.into(),
                path: format!("C:/refract-status-no-such-repo/{id}"),
                name: id.into(),
                default_branch: "main".into(),
                added_at: "2026-01-01T00:00:00.000Z".into(),
                color: None,
                mcp_policy: None,
                restricted_folders: Vec::new(),
                trusted: false,
            })
            .await
            .unwrap();
    }
    for row in rows {
        store.add_session(row).await.unwrap();
    }
    let registry = Arc::new(tokio::sync::Mutex::new(store));
    let settings = Arc::new(tokio::sync::Mutex::new(
        crate::store::settings::SettingsStore::open(&dir)
            .await
            .unwrap(),
    ));
    let events =
        crate::events::EventSink::new(Arc::new(std::sync::Mutex::new(None)), registry.clone());
    SessionManager::new(registry, settings, events)
}

#[tokio::test]
async fn a_personal_caller_reads_the_status_of_a_session_in_another_project() {
    let manager = manager_with(vec![
        project("mine", "home"),
        project("theirs", "other"),
        personal(),
    ])
    .await;
    let agent = manager.get_or_create_agent("pa");

    let out = get_status(&agent, &json!({ "id": "theirs" }))
        .await
        .unwrap();

    assert_eq!(out["id"], "theirs");
    assert_eq!(out["project"]["name"], "other");
}

#[tokio::test]
async fn a_personal_caller_cannot_read_its_own_status() {
    let manager = manager_with(vec![project("mine", "home"), personal()]).await;
    let agent = manager.get_or_create_agent("pa");

    let err = get_status(&agent, &json!({ "id": "pa" }))
        .await
        .unwrap_err();

    assert_eq!(err.code, NOT_FOUND);
}

#[tokio::test]
async fn a_project_caller_cannot_read_the_personal_agent_status_with_the_switch_on() {
    let manager = manager_with(vec![project("mine", "home"), personal()]).await;
    set_switch(&manager, true).await;
    let agent = manager.get_or_create_agent("mine");

    let err = get_status(&agent, &json!({ "id": "pa" }))
        .await
        .unwrap_err();

    assert_eq!(err.code, NOT_FOUND);
}

async fn set_switch(manager: &SessionManager, enabled: bool) {
    manager
        .settings
        .lock()
        .await
        .set_personal_agent_messageable(enabled)
        .await
        .unwrap();
}

fn listed_ids(out: &Value) -> Vec<String> {
    out["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn the_list_tool_reads_the_switch_on_every_call() {
    let manager = manager_with(vec![project("mine", "home"), personal()]).await;
    let agent = manager.get_or_create_agent("mine");

    let on = list(&agent, &json!({})).await.unwrap();
    set_switch(&manager, false).await;
    let off = list(&agent, &json!({})).await.unwrap();

    assert!(listed_ids(&on).contains(&"pa".to_string()));
    assert_eq!(listed_ids(&off), ["mine"]);
}

#[tokio::test]
async fn a_stopped_personal_agent_refuses_a_message_and_is_not_started() {
    let manager = manager_with(vec![project("mine", "home"), personal()]).await;
    let agent = manager.get_or_create_agent("mine");
    let args = json!({ "id": "pa", "text": "hi" });

    let err = crate::agent_tools::sessions_send::send(&agent, &args)
        .await
        .unwrap_err();

    assert_eq!(
        err.code,
        crate::agent_tools::sessions_send::SESSION_NOT_RUNNING
    );
    assert!(manager.get_agent("pa").is_none());
}

#[tokio::test]
async fn the_send_tool_hides_the_personal_agent_when_the_switch_is_off() {
    let manager = manager_with(vec![project("mine", "home"), personal()]).await;
    set_switch(&manager, false).await;
    let agent = manager.get_or_create_agent("mine");
    let args = json!({ "id": "pa", "text": "hi" });

    let err = crate::agent_tools::sessions_send::send(&agent, &args)
        .await
        .unwrap_err();

    assert_eq!(err.code, NOT_FOUND);
}
