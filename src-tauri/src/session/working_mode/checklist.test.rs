use std::sync::Mutex;

use serde_json::Value;

use super::super::{
    keep_modes_in_scratch_for_test, set_away_from_director_for_test,
    set_launched_director_for_test, set_mode_with,
};
use crate::checklist::store::LiveSession;
use crate::checklist::test_support::{checklist, item};
use crate::session::subagents::test_support::{agent_fixture, AgentFixture};
use crate::store::registry::Session;

/// A Session shaped like the fixture's with its own id and parent, holding a list of its own.
async fn add_session_with_list(fx: &AgentFixture, id: &str, parent: &str, manager: bool) {
    {
        let mut registry = fx.manager.registry.lock().await;
        let mut row: Session = registry.snapshot().sessions[0].clone();
        row.id = id.to_string();
        row.parent_session_id = Some(parent.to_string());
        row.worktree_path = Some(format!("{}-{id}", row.worktree_path.as_deref().unwrap()));
        row.branch = Some(id.to_string());
        row.manager = manager;
        registry.add_session(row).await.unwrap();
    }
    seed(fx, id).await;
}

async fn seed(fx: &AgentFixture, id: &str) {
    let live = LiveSession::check(id, |_| true, |_| false).unwrap();
    fx.manager
        .checklists()
        .apply(&live, |file| {
            file.active = Some(checklist(vec![item("i1")]));
            Ok(())
        })
        .await
        .unwrap();
}

/// A Director with two Managers, each holding a list of its own beside the shared one.
async fn director_tree() -> AgentFixture {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    seed(&fx, &fx.id).await;
    add_session_with_list(&fx, "m1", &fx.id, true).await;
    add_session_with_list(&fx, "m2", &fx.id, true).await;
    fx
}

async fn leave(fx: &AgentFixture, target: &str) -> Vec<String> {
    let sent = Mutex::new(Vec::<Value>::new());
    set_mode_with(&fx.agent, target, |payload| {
        sent.lock().unwrap().push(payload)
    })
    .await
    .unwrap();
    let mut told: Vec<String> = sent
        .into_inner()
        .unwrap()
        .iter()
        .map(|p| p["sessionId"].as_str().unwrap().to_string())
        .collect();
    told.sort();
    told
}

#[tokio::test]
async fn leaving_director_tells_each_manager_once_and_not_the_director() {
    let fx = director_tree().await;
    set_launched_director_for_test(&fx.agent, true).await;

    assert_eq!(leave(&fx, "interactive").await, ["m1", "m2"]);
}

#[tokio::test]
async fn leaving_away_from_director_for_interactive_tells_the_managers() {
    let fx = director_tree().await;
    set_away_from_director_for_test(&fx.agent).await;

    assert_eq!(leave(&fx, "interactive").await, ["m1", "m2"]);
}

#[tokio::test]
async fn going_from_director_to_away_keeps_the_tree_and_tells_nobody() {
    let fx = director_tree().await;
    set_launched_director_for_test(&fx.agent, true).await;

    assert!(leave(&fx, "away").await.is_empty());
}

#[tokio::test]
async fn a_session_not_in_director_tells_nobody_when_it_switches() {
    let fx = director_tree().await;
    set_launched_director_for_test(&fx.agent, false).await;

    assert!(leave(&fx, "plan").await.is_empty());
}
