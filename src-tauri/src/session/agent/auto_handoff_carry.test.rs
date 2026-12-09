// What a handoff's launch step carries into the new Conversation: the goal (and its pause), the
// summary prompt, the working mode and the checklist. A node stub stands in for omp and logs every RPC.
use serde_json::json;

use super::*;
use crate::checklist::store::LiveSession;
use crate::checklist::test_support::{checklist, item};
use crate::session::agent::pause_subagents::fixture::{fixture, Fixture};
use crate::session::auto_handoff::first_turn_text;
use crate::session::auto_handoff_run::HandoffSteps;
use crate::session::{goal, working_mode};

const SUMMARY: &str = "the summary";

async fn idle_fixture() -> Fixture {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    fx
}

async fn report_goal(fx: &Fixture, status: &str) {
    let frame = json!({ "type": "goal_updated", "goal": {
        "id": "g1", "objective": "count to ten", "status": status,
        "tokenBudget": 5000, "tokensUsed": 7 } });
    goal::on_frame(&fx.agent, "goal_updated", &frame).await;
}

/// The commands a handoff launch is about, in order; `goal` carries its op.
async fn launch_trace(fx: &Fixture) -> Vec<String> {
    fx.rpcs()
        .await
        .iter()
        .filter_map(|cmd| match cmd["type"].as_str()? {
            "goal" => Some(format!("goal:{}", cmd["op"].as_str()?)),
            kind @ ("new_session" | "prompt") => Some(kind.to_string()),
            _ => None,
        })
        .collect()
}

async fn prompts(fx: &Fixture) -> Vec<String> {
    fx.rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].as_str().unwrap().to_string())
        .collect()
}

async fn launch(fx: &Fixture) {
    let steps = AgentHandoffSteps::new(fx.agent.clone(), "c1".into());
    steps
        .launch_new(first_turn_text(SUMMARY))
        .await
        .unwrap_or_else(|e| panic!("{}", e.message));
}

/// Drives launch_new from Idle; the Stopped relaunch is proven by the live check.
#[tokio::test]
async fn idle_launch_recreates_an_active_goal_with_its_budget_before_the_summary_prompt() {
    let fx = idle_fixture().await;
    report_goal(&fx, "active").await;

    launch(&fx).await;

    assert_eq!(
        launch_trace(&fx).await,
        ["new_session", "goal:create", "prompt"]
    );
    let rpcs = fx.rpcs().await;
    let create = rpcs.iter().find(|c| c["type"] == "goal").unwrap();
    assert_eq!(create["objective"], "count to ten");
    assert_eq!(create["token_budget"], 5000);
    assert_eq!(prompts(&fx).await, [first_turn_text(SUMMARY)]);
    assert!(prompts(&fx).await[0].ends_with("\n\ncontinue"));
    fx.finish().await;
}

/// Drives launch_new from Idle; the Stopped relaunch is proven by the live check.
#[tokio::test]
async fn idle_launch_recreates_a_paused_goal_and_pauses_it_again_before_the_prompt() {
    let fx = idle_fixture().await;
    report_goal(&fx, "paused").await;

    launch(&fx).await;

    assert_eq!(
        launch_trace(&fx).await,
        ["new_session", "goal:create", "goal:pause", "prompt"]
    );
    fx.finish().await;
}

/// Drives launch_new from Idle; the Stopped relaunch is proven by the live check.
#[tokio::test]
async fn idle_launch_creates_no_goal_when_the_conversation_had_none() {
    let fx = idle_fixture().await;

    launch(&fx).await;

    assert_eq!(launch_trace(&fx).await, ["new_session", "prompt"]);
    fx.finish().await;
}

/// Drives launch_new from Idle; the Stopped relaunch is proven by the live check.
#[tokio::test]
async fn idle_launch_keeps_away_mode_and_the_checklist_intact() {
    let fx = idle_fixture().await;
    working_mode::away::enter_for_test(&fx.agent).await;
    let live = LiveSession::check(fx.agent.session_id(), |_| true, |_| false).unwrap();
    fx.manager
        .checklists()
        .apply(&live, |file| {
            file.active = Some(checklist(vec![item("i1"), item("i2")]));
            Ok(())
        })
        .await
        .unwrap();

    launch(&fx).await;

    assert!(working_mode::is_away(&fx.agent).await);
    let kept = fx
        .manager
        .checklists()
        .apply(&live, |file| Ok(file.active.clone()))
        .await
        .unwrap()
        .unwrap();
    let ids: Vec<&str> = kept.items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, ["i1", "i2"]);
    fx.finish().await;
}

/// Drives launch_new from Idle; the Stopped relaunch is proven by the live check.
#[tokio::test]
async fn idle_launch_keeps_plan_mode_and_its_goal_refusal_never_stops_the_handoff() {
    let fx = idle_fixture().await;
    report_goal(&fx, "active").await;
    working_mode::set_launched_plan_for_test(&fx.agent, true).await;

    launch(&fx).await;

    assert!(working_mode::is_plan(&fx.agent).await);
    let trace = launch_trace(&fx).await;
    assert_eq!(trace, ["new_session", "prompt"], "no goal RPC in Plan mode");
    let sent = prompts(&fx).await;
    assert_eq!(sent.len(), 1, "{sent:?}");
    let carried = first_turn_text(SUMMARY);
    assert!(sent[0].starts_with(&carried), "{}", sent[0]);
    assert!(
        sent[0][carried.len()..].contains("Plan mode is on"),
        "the plan instruction rides on the first prompt: {}",
        sent[0]
    );
    fx.finish().await;
}
