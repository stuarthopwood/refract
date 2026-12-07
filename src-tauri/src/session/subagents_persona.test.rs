use serde_json::{json, Value};

use super::super::test_support::{agent_fixture, AgentFixture};
use super::super::{current_summaries_value, on_exit, on_frame};
use crate::personas::Tone;

const PROJECT: &str = "repo-synth";

async fn start(fx: &AgentFixture, tool_call_id: &str, names: &[&str]) {
    let tasks: Vec<Value> = names
        .iter()
        .map(|name| json!({ "name": name, "agent": "reviewer", "task": "Review the diff." }))
        .collect();
    let frame = json!({
        "toolName": "task",
        "toolCallId": tool_call_id,
        "args": { "tasks": tasks },
    });
    on_frame(&fx.agent, "tool_execution_start", &frame).await;
}

async fn first_summary(fx: &AgentFixture) -> Value {
    current_summaries_value(&fx.agent).await[0].clone()
}

fn held(fx: &AgentFixture, task_name: &str) -> bool {
    fx.manager.personas().holds(PROJECT, task_name)
}

fn reserve_one(fx: &AgentFixture) -> String {
    let reserved = fx.manager.personas().reserve(PROJECT, 1, Tone::Normal, &[]);
    reserved[0].task_name.clone()
}

async fn finish(fx: &AgentFixture, tool_call_id: &str) {
    let frame = json!({
        "toolName": "task",
        "toolCallId": tool_call_id,
        "result": { "details": { "progress": [{ "status": "completed", "durationMs": 5 }] } },
    });
    on_frame(&fx.agent, "tool_execution_end", &frame).await;
}

#[tokio::test]
async fn a_reserved_name_is_claimed_and_shown_with_its_omp_id() {
    let fx = agent_fixture(false).await;
    let task_name = reserve_one(&fx);
    start(&fx, "t1", &[&task_name]).await;

    let summary = first_summary(&fx).await;
    assert_eq!(summary["persona"]["taskName"], task_name);
    assert_eq!(summary["ompId"], task_name);
    assert!(held(&fx, &task_name));
}

#[tokio::test]
async fn an_omp_fallback_name_gets_a_display_persona_and_keeps_its_omp_id() {
    let fx = agent_fixture(false).await;
    start(&fx, "t1", &["Flake2668"]).await;

    let summary = first_summary(&fx).await;
    assert_eq!(summary["ompId"], "Flake2668");
    let assigned = summary["persona"]["taskName"].as_str().unwrap();
    assert_ne!(assigned, "Flake2668");
    assert!(held(&fx, assigned));
}

#[tokio::test]
async fn a_name_the_agent_chose_is_left_alone() {
    let fx = agent_fixture(false).await;
    start(&fx, "t1", &["RefactorLane"]).await;

    let summary = first_summary(&fx).await;
    assert!(summary.get("persona").is_none());
    assert!(summary.get("ompId").is_none());
    assert_eq!(summary["name"], "RefactorLane");
    assert!(!held(&fx, "RefactorLane"));
}

#[tokio::test]
async fn personas_off_neither_claims_nor_assigns() {
    let fx = agent_fixture(false).await;
    let task_name = reserve_one(&fx);
    fx.manager
        .settings
        .lock()
        .await
        .set_agent_personas(false)
        .await
        .unwrap();
    start(&fx, "t1", &[&task_name, "Flake2668"]).await;

    let summaries = current_summaries_value(&fx.agent).await;
    for summary in summaries.as_array().unwrap() {
        assert!(summary.get("persona").is_none(), "{summary}");
        assert!(summary.get("ompId").is_none(), "{summary}");
    }
    assert!(
        fx.manager.personas().release_session(&fx.id) == 0,
        "no running entry was registered"
    );
}

#[tokio::test]
async fn a_finished_subagent_frees_its_name() {
    let fx = agent_fixture(false).await;
    let task_name = reserve_one(&fx);
    start(&fx, "t1", &[&task_name]).await;
    assert!(held(&fx, &task_name));

    finish(&fx, "t1").await;

    assert!(!held(&fx, &task_name));
    let summary = first_summary(&fx).await;
    assert_eq!(summary["persona"]["taskName"], task_name, "still shown");
}

#[tokio::test]
async fn a_fallback_persona_is_freed_when_the_process_exits() {
    let fx = agent_fixture(false).await;
    start(&fx, "t1", &["Flake2668"]).await;
    let assigned = first_summary(&fx).await["persona"]["taskName"]
        .as_str()
        .unwrap()
        .to_string();

    on_exit(&fx.agent, None, false, false).await;

    assert!(!held(&fx, &assigned));
}

#[tokio::test]
async fn pausing_frees_the_names_the_session_holds() {
    let fx = agent_fixture(false).await;
    let task_name = reserve_one(&fx);
    start(&fx, "t1", &[&task_name, "Flake2668"]).await;
    let assigned = current_summaries_value(&fx.agent).await[1]["persona"]["taskName"]
        .as_str()
        .unwrap()
        .to_string();

    fx.agent.pause().await.unwrap();

    assert!(!held(&fx, &task_name));
    assert!(!held(&fx, &assigned));
}

#[tokio::test]
async fn stopping_archiving_deleting_and_quitting_all_free_the_names_through_shutdown() {
    let fx = agent_fixture(false).await;
    let task_name = reserve_one(&fx);
    start(&fx, "t1", &[&task_name, "Flake2668"]).await;
    let assigned = current_summaries_value(&fx.agent).await[1]["persona"]["taskName"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(held(&fx, &task_name) && held(&fx, &assigned));

    fx.agent.shutdown().await;

    assert!(!held(&fx, &task_name));
    assert!(!held(&fx, &assigned));
}
