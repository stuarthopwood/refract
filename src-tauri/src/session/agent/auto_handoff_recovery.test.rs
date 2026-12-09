// The agent side of a failed or competing handoff: the failure notice, the shared guard, the one
// notice, the tool's JSON results and the launch's tool registration. Call counts are far past any
// threshold, so none of these depends on the test-only threshold override.
use std::time::Duration;

use serde_json::{json, Value};

use crate::agent_tools::handoff_tool::{handoff, refusal};
use crate::events::goal::payloads_for_test;
use crate::session::agent::launch_support::launch_tool_access;
use crate::session::agent::pause_subagents::fixture::{fixture, Fixture};
use crate::session::agent::SessionStatus;
use crate::session::auto_handoff::State;
use crate::session::auto_handoff_run::{run, HandoffSteps, Outcome, Resumed};
use crate::session::token_guard::{on_conversation_reset, on_history_loaded};

use super::super::auto_handoff_steps::AgentHandoffSteps;
use super::reset_if_new_conversation;

const EVENT: &str = "token-guard:auto-handoff";
const FAR_PAST: usize = 5000;

fn history(calls: usize) -> Vec<Value> {
    (0..calls).map(|_| json!({ "role": "assistant" })).collect()
}

fn count(fx: &Fixture, phase: &str) -> usize {
    payloads_for_test(fx.agent.session_id(), EVENT)
        .iter()
        .filter(|p| p["phase"] == phase)
        .count()
}

async fn prompt_messages(fx: &Fixture) -> Vec<String> {
    fx.rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn a_failed_summary_tells_the_agent_on_its_next_prompt() {
    let fx = fixture(&[], &[]).await;
    // Not idle, so the summary turn cannot start and the failure comes before anything is stopped.
    let steps = AgentHandoffSteps::new(fx.agent.clone(), "c1".into());

    let outcome = run(fx.agent.auto_handoff(), &steps, false).await;

    assert!(matches!(outcome, Outcome::Failed(_)), "{outcome:?}");
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    fx.agent.send("next question".into(), None).await.unwrap();
    let prompts = prompt_messages(&fx).await;
    assert_eq!(prompts.len(), 1, "{prompts:?}");
    assert!(prompts[0].contains("Handoff failed"), "{prompts:?}");
    assert!(prompts[0].ends_with("next question"), "{prompts:?}");
    fx.finish().await;
}

#[tokio::test]
async fn a_manual_hand_off_in_progress_refuses_the_tool_and_stands_the_automatic_flow_down() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    on_conversation_reset(&fx.agent, Some(&history(FAR_PAST))).await;
    fx.agent.auto_handoff().lock().unwrap().notified_at_calls = Some(100);
    let agent = fx.agent.clone();
    let handing_off = tokio::spawn(async move { agent.hand_off().await });
    fx.until_rpc("prompt").await;

    let refused = fx
        .agent
        .request_handoff_by_tool("my summary".into(), refusal)
        .await
        .unwrap_err();
    let owns_settle = fx.agent.on_auto_handoff_settle().await;

    assert!(refused.contains("already in progress"), "{refused}");
    assert!(
        !owns_settle,
        "an automatic run must not start beside a manual one"
    );
    assert_eq!(count(&fx, "started"), 0);
    fx.agent
        .handle_frame(json!({ "type": "agent_start" }))
        .await;
    fx.agent
        .handle_frame(json!({ "type": "message_end", "message": {
            "role": "assistant", "content": "the summary" } }))
        .await;
    fx.agent
        .handle_frame(json!({ "type": "session_settled" }))
        .await;
    let result = tokio::time::timeout(Duration::from_secs(5), handing_off)
        .await
        .expect("the manual handoff finishes")
        .unwrap();
    assert!(result.is_ok(), "{result:?}");
    assert!(!fx.agent.auto_handoff().lock().unwrap().in_progress);
    fx.finish().await;
}

#[tokio::test]
async fn the_notice_goes_once_across_the_send_path_and_a_settle() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    on_history_loaded(&fx.agent, &history(FAR_PAST)).await;

    fx.agent.send("first".into(), None).await.unwrap();
    fx.agent.on_auto_handoff_settle().await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    fx.agent.send("second".into(), None).await.unwrap();

    let prompts = prompt_messages(&fx).await;
    assert_eq!(prompts.len(), 2, "{prompts:?}");
    assert!(prompts[0].contains("Long conversation:"), "{prompts:?}");
    assert!(!prompts[1].contains("Long conversation:"), "{prompts:?}");
    assert_eq!(count(&fx, "notified"), 1);
    assert!(fx.agent.state.lock().await.pending_agent_notice.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn the_tool_answers_ok_true_with_a_message_when_the_handoff_is_accepted() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(FAR_PAST))).await;

    let result = handoff(&fx.agent, &json!({ "summary": "my summary" }))
        .await
        .unwrap();

    assert_eq!(result["ok"], true);
    assert!(
        result["message"].as_str().unwrap().contains("turn ends"),
        "{result}"
    );
    assert!(result.get("reason").is_none(), "{result}");
    fx.finish().await;
}

#[tokio::test]
async fn the_tool_answers_ok_false_with_the_reason_below_the_threshold() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(3))).await;

    let result = handoff(&fx.agent, &json!({ "summary": "my summary" }))
        .await
        .unwrap();

    assert_eq!(result["ok"], false);
    assert!(
        result["reason"].as_str().unwrap().contains("Not available"),
        "{result}"
    );
    fx.finish().await;
}

#[tokio::test]
async fn the_tool_answers_ok_false_after_a_failed_attempt() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(FAR_PAST))).await;
    fx.agent.auto_handoff().lock().unwrap().failed = true;

    let result = handoff(&fx.agent, &json!({ "summary": "my summary" }))
        .await
        .unwrap();

    assert_eq!(result["ok"], false);
    assert!(
        result["reason"].as_str().unwrap().contains("failed"),
        "{result}"
    );
    fx.finish().await;
}

#[tokio::test]
async fn the_tool_rejects_input_that_is_not_exactly_a_summary() {
    let fx = fixture(&[], &[]).await;

    assert!(handoff(&fx.agent, &json!({})).await.is_err());
    assert!(handoff(&fx.agent, &json!({ "summary": "" })).await.is_err());
    fx.finish().await;
}

#[tokio::test]
async fn the_launch_registers_the_tool_from_the_saved_setting() {
    let fx = fixture(&[], &[]).await;
    let session = fx.agent.require_session().await.unwrap();
    for saved in [true, false] {
        fx.agent
            .settings
            .lock()
            .await
            .set_auto_handoff(saved)
            .await
            .unwrap();

        let access = launch_tool_access(&fx.agent, &session).await;

        assert_eq!(access.auto_handoff, saved);
    }
    fx.finish().await;
}

#[tokio::test]
async fn a_manual_hand_off_is_refused_while_an_automatic_run_holds_the_claim() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    assert!(fx.agent.auto_handoff().lock().unwrap().begin());

    let err = fx.agent.hand_off().await.unwrap_err();

    assert_eq!(err.code, "handoff-in-progress");
    assert!(
        fx.agent.auto_handoff().lock().unwrap().in_progress,
        "a refused click must not release the automatic run's claim"
    );
    assert!(prompt_messages(&fx).await.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn a_failed_manual_hand_off_leaves_automatic_handoff_on() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    let agent = fx.agent.clone();
    let handing_off = tokio::spawn(async move { agent.hand_off().await });
    fx.until_rpc("prompt").await;
    // The Session stops mid-summary: the manual hand off fails after it has claimed the guard.
    fx.agent
        .set_status(SessionStatus::Stopped, None, None)
        .await;

    let result = tokio::time::timeout(Duration::from_secs(5), handing_off)
        .await
        .expect("the manual handoff finishes")
        .unwrap();

    assert_eq!(result.unwrap_err().code, "handoff-stopped");
    {
        let mut state = fx.agent.auto_handoff().lock().unwrap();
        assert!(!state.in_progress);
        assert!(
            !state.failed,
            "a manual failure must not stand automatic handoff down"
        );
        assert!(state.begin(), "the automatic handoff can still claim");
    }
    fx.finish().await;
}

#[tokio::test]
async fn a_manual_hand_off_refused_because_the_session_is_not_idle_leaves_the_state_untouched() {
    let fx = fixture(&[], &[]).await;
    fx.agent
        .set_status(SessionStatus::Stopped, None, None)
        .await;
    {
        let mut state = fx.agent.auto_handoff().lock().unwrap();
        state.notified_at_calls = Some(7);
        state.failed = true;
    }
    let before = fx.agent.auto_handoff().lock().unwrap().clone();

    let err = fx.agent.hand_off().await.unwrap_err();

    assert_eq!(err.code, "not-idle");
    assert_eq!(*fx.agent.auto_handoff().lock().unwrap(), before);
    fx.finish().await;
}

#[tokio::test]
async fn a_failure_in_the_new_conversation_gives_it_a_fresh_state_and_a_kept_one_stays_failed() {
    let fx = fixture(&[], &[]).await;
    let setting_on = fx.agent.settings.lock().await.get().auto_handoff;
    {
        let mut state = fx.agent.auto_handoff().lock().unwrap();
        state.notified_at_calls = Some(520);
        state.failed = true;
    }

    reset_if_new_conversation(&fx.agent, &Outcome::Failed("kept".into())).await;
    assert!(
        fx.agent.auto_handoff().lock().unwrap().failed,
        "the old Conversation is still running: automatic handoff stays stood down"
    );

    reset_if_new_conversation(
        &fx.agent,
        &Outcome::FailedInNewConversation("landed".into()),
    )
    .await;
    assert_eq!(
        *fx.agent.auto_handoff().lock().unwrap(),
        State::for_conversation(setting_on)
    );
    fx.finish().await;
}

#[tokio::test]
async fn resuming_finds_the_new_conversation_live_after_a_launch_that_got_that_far() {
    let fx = fixture(&[], &[]).await;
    let steps = AgentHandoffSteps::new(fx.agent.clone(), "c1".into());

    assert_eq!(steps.resume_old().await.unwrap(), Resumed::New);
    fx.finish().await;
}

#[tokio::test]
async fn resuming_without_a_saved_file_refuses_and_says_to_restart_the_session() {
    let fx = fixture(&[], &[]).await;
    // The stop already took the process; no file was recorded for the old Conversation.
    let process = fx.agent.state.lock().await.process.take();
    let steps = AgentHandoffSteps::new(fx.agent.clone(), "c1".into());

    let err = steps.resume_old().await.unwrap_err();

    assert!(
        err.message.to_lowercase().contains("restart the session"),
        "{}",
        err.message
    );
    fx.agent.state.lock().await.process = process;
    fx.finish().await;
}
