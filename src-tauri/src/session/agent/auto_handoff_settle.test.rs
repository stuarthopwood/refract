// The settled-turn wiring of the automatic handoff (#2670): the notice reaches the agent once, a
// Conversation reset clears the bookkeeping, and the tool request is checked and flagged under one lock.
use serde_json::{json, Value};

use crate::agent_tools::handoff_tool::refusal;
use crate::session::agent::pause_subagents::fixture::fixture;
use crate::session::token_guard::on_conversation_reset;

fn history(calls: usize) -> Vec<Value> {
    (0..calls).map(|_| json!({ "role": "assistant" })).collect()
}

#[tokio::test]
async fn the_notice_is_queued_once_when_the_count_first_reaches_the_threshold() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;

    assert!(!fx.agent.on_auto_handoff_settle().await);
    assert!(!fx.agent.on_auto_handoff_settle().await);

    let notices = fx.agent.state.lock().await.pending_agent_notice.clone();
    assert_eq!(notices.len(), 1, "{notices:?}");
    assert!(notices[0].contains("refract_handoff"));
    assert_eq!(
        fx.agent.auto_handoff().lock().unwrap().notified_at_calls,
        Some(500)
    );
    fx.finish().await;
}

#[tokio::test]
async fn no_notice_is_queued_below_the_threshold() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(499))).await;

    assert!(!fx.agent.on_auto_handoff_settle().await);

    assert!(fx.agent.state.lock().await.pending_agent_notice.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn a_new_conversation_clears_a_finished_handoff() {
    let fx = fixture(&[], &[]).await;
    {
        let mut state = fx.agent.auto_handoff().lock().unwrap();
        state.done = true;
        state.notified_at_calls = Some(500);
    }

    on_conversation_reset(&fx.agent, None).await;

    let state = fx.agent.auto_handoff().lock().unwrap().clone();
    assert!(!state.done && state.notified_at_calls.is_none());
    fx.finish().await;
}

#[tokio::test]
async fn a_reset_during_a_running_handoff_keeps_its_claim() {
    let fx = fixture(&[], &[]).await;
    fx.agent.auto_handoff().lock().unwrap().in_progress = true;

    on_conversation_reset(&fx.agent, None).await;

    assert!(fx.agent.auto_handoff().lock().unwrap().in_progress);
    fx.finish().await;
}

#[tokio::test]
async fn a_tool_request_below_the_threshold_is_refused_and_flags_nothing() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(10))).await;

    let result = fx
        .agent
        .request_handoff_by_tool("summary".into(), refusal)
        .await;

    assert!(result.unwrap_err().contains("500"));
    let state = fx.agent.auto_handoff().lock().unwrap().clone();
    assert!(!state.tool_requested && state.handed_summary.is_none());
    fx.finish().await;
}

#[tokio::test]
async fn an_accepted_tool_request_keeps_the_agents_summary() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;

    let first = fx
        .agent
        .request_handoff_by_tool("my summary".into(), refusal)
        .await;

    assert!(first.is_ok());
    let state = fx.agent.auto_handoff().lock().unwrap().clone();
    assert!(state.tool_requested);
    assert_eq!(state.handed_summary.as_deref(), Some("my summary"));
    fx.finish().await;
}

#[tokio::test]
async fn turning_the_setting_off_drops_a_pending_tool_request_at_the_next_settle() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;
    fx.agent
        .request_handoff_by_tool("my summary".into(), refusal)
        .await
        .unwrap();
    fx.agent
        .settings
        .lock()
        .await
        .set_auto_handoff(false)
        .await
        .unwrap();

    assert!(!fx.agent.on_auto_handoff_settle().await);

    let state = fx.agent.auto_handoff().lock().unwrap().clone();
    assert!(!state.tool_requested && state.handed_summary.is_none());
    fx.finish().await;
}
