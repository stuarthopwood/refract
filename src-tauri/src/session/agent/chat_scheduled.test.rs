// Story #2644 US2: the scheduled turn lands whatever the agent is doing. A scheduled run reaches
// the agent through `send_checklist_item_steered`, so each scenario drives that call against a
// stub OMP in the state the scenario names.

use std::time::Duration;

use super::tests::{prompt_behaviours, prompts};
use super::*;
use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
use crate::session::agent::status::idle_stop;

const TURN: &str = "<turn/>";

#[tokio::test]
async fn us2_1_an_idle_stopped_agent_is_started_before_the_turn_is_sent() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    {
        let mut state = fx.agent.state.lock().await;
        state.status = SessionStatus::Stopped;
        state.stop_reason = Some(idle_stop::REASON);
    }

    // The scratch Session has no worktree, so the start fails with that code: a send that never
    // tried to start would fail with `agent-not-running` instead.
    let err = fx
        .agent
        .send_checklist_item_steered(TURN.to_string())
        .await
        .unwrap_err();

    assert_eq!(err.code, "worktree-missing");
    fx.finish().await;
}

#[tokio::test]
async fn us2_1_an_agent_stopped_for_another_reason_is_not_woken_by_the_schedule() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    {
        let mut state = fx.agent.state.lock().await;
        state.status = SessionStatus::Stopped;
        state.stop_reason = Some("agent-exited");
    }

    let err = fx
        .agent
        .send_checklist_item_steered(TURN.to_string())
        .await
        .unwrap_err();

    assert_eq!(err.code, "agent-not-running");
    fx.finish().await;
}

#[tokio::test]
async fn us2_2_a_turn_in_progress_receives_the_scheduled_turn_as_a_steer_not_a_queue() {
    for status in [SessionStatus::Working, SessionStatus::NeedsYou] {
        let fx = fixture_with(Stub {
            queue_prompts: true,
            ..Stub::default()
        })
        .await;
        fx.agent.state.lock().await.status = status;

        let delivery = fx.agent.send_checklist_item_steered(TURN.to_string()).await;

        assert_eq!(delivery.unwrap(), MessageDelivery::Sent, "{status:?}");
        assert_eq!(
            prompt_behaviours(&fx).await,
            [Some("steer".to_string())],
            "{status:?}"
        );
        fx.finish().await;
    }
}

#[tokio::test]
async fn us2_3_a_turn_waiting_on_a_subagent_gets_the_turn_at_once_not_after_the_wait() {
    let fx = fixture_with(Stub {
        running: &["sub-1"],
        queue_prompts: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    let started = tokio::time::Instant::now();

    let delivery = fx.agent.send_checklist_item_steered(TURN.to_string()).await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, [TURN]);
    assert!(started.elapsed() < Duration::from_millis(SCHEDULED_SHAKE_WAIT_MS));
    fx.finish().await;
}

#[tokio::test]
async fn us2_4_the_send_is_noted_for_the_normal_reaper_and_the_agent_is_not_stopped_by_it() {
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.status = SessionStatus::Idle;
    assert_eq!(fx.agent.last_activity_ms().await, None);

    fx.agent
        .send_checklist_item_steered(TURN.to_string())
        .await
        .unwrap();

    // The reaper's idle clock starts at the send, and Refract sent nothing that stops the agent.
    assert!(fx.agent.last_activity_ms().await.is_some());
    let stops = fx
        .rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] != "prompt" && cmd["type"] != "get_state")
        .count();
    assert_eq!(stops, 0);
    assert_eq!(fx.agent.state.lock().await.status, SessionStatus::Idle);
    fx.finish().await;
}

#[tokio::test]
async fn us2_5_a_paused_session_holds_the_turn_and_sends_it_on_resume() {
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.pause.hold_for_test(Vec::new());

    let delivery = fx.agent.send_checklist_item_steered(TURN.to_string()).await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Held);
    assert!(prompts(&fx).await.is_empty());
    fx.agent.resume().await.unwrap();
    assert_eq!(prompts(&fx).await, [TURN]);
    fx.finish().await;
}
