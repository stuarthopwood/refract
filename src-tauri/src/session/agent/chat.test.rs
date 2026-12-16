use std::time::Duration;

use super::*;

#[test]
fn a_paused_target_holds_whatever_its_response_says() {
    assert_eq!(
        delivery_of(true, &json!({ "queued": true })),
        MessageDelivery::Held
    );
    assert_eq!(delivery_of(true, &Value::Null), MessageDelivery::Held);
}

#[test]
fn a_working_target_queues_the_message() {
    assert_eq!(
        delivery_of(false, &json!({ "queued": true })),
        MessageDelivery::Queued
    );
}

#[test]
fn an_idle_target_takes_the_message_at_once() {
    assert_eq!(
        delivery_of(false, &json!({ "queued": false })),
        MessageDelivery::Sent
    );
    assert_eq!(delivery_of(false, &json!({})), MessageDelivery::Sent);
}

#[test]
fn only_an_idle_non_drain_prompt_that_asks_for_it_is_decorated() {
    assert!(should_decorate(false, false, true));
    assert!(!should_decorate(true, false, true));
    assert!(!should_decorate(false, true, true));
}

#[test]
fn session_messages_are_never_decorated() {
    assert!(!should_decorate(false, false, false));
}

#[tokio::test]
async fn a_rejected_prompt_keeps_the_notice_for_the_next_send() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        fail_once: Some("prompt"),
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.pending_agent_notice = vec!["Handoff failed: boom".to_string()];

    let err = fx.agent.send("first".to_string(), None).await.unwrap_err();
    assert_eq!(err.code, "prompt-failed");
    assert_eq!(
        fx.agent.state.lock().await.pending_agent_notice,
        ["Handoff failed: boom"]
    );

    fx.agent.send("second".to_string(), None).await.unwrap();

    let prompts: Vec<String> = fx
        .rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].as_str().unwrap().to_string())
        .collect();
    // The agent never saw the first prompt, so the second one carries the notice.
    assert_eq!(prompts.len(), 2);
    assert_eq!(prompts[1], "[Refract] Handoff failed: boom\n\nsecond");
    assert!(fx.agent.state.lock().await.pending_agent_notice.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn a_written_prompt_whose_response_a_chunk_failure_ate_counts_as_sent() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        chunk_fail_on: Some("prompt"),
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.pending_agent_notice = vec!["Handoff failed: boom".to_string()];

    let sent = fx.agent.send("first".to_string(), None).await.unwrap();

    assert_eq!(sent, json!({ "queued": false }));
    // OMP got the notice with the prompt, so it must not come back for the next send.
    assert!(fx.agent.state.lock().await.pending_agent_notice.is_empty());
    assert_eq!(
        prompts(&fx).await,
        ["[Refract] Handoff failed: boom\n\nfirst"]
    );
    assert!(
        fx.notices().await.is_empty(),
        "no prompt-failed notice: {:?}",
        fx.notices().await
    );
    fx.finish().await;
}

#[tokio::test]
async fn a_prompt_that_never_reached_a_stopped_process_fails_and_keeps_the_notice() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    let process = fx.agent.state.lock().await.process.clone().unwrap();
    process.stop().await;
    fx.agent.state.lock().await.pending_agent_notice = vec!["Handoff failed: boom".to_string()];

    let err = fx.agent.send("first".to_string(), None).await.unwrap_err();

    assert_eq!(err.code, "prompt-failed");
    // OMP never saw the prompt, so the notice rides with the next send.
    assert_eq!(
        fx.agent.state.lock().await.pending_agent_notice,
        ["Handoff failed: boom"]
    );
    assert!(prompts(&fx).await.is_empty());
    fx.finish().await;
}

pub(super) async fn prompts(
    fx: &crate::session::agent::pause_subagents::fixture::Fixture,
) -> Vec<String> {
    fx.rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].as_str().unwrap().to_string())
        .collect()
}

/// Marks a shake as in flight, the way a settle's claim does, so a send finds one to wait for.
async fn shake_in_flight(fx: &crate::session::agent::pause_subagents::fixture::Fixture) {
    fx.agent
        .with_token_guard_state(|s| assert!(s.claim_shake(1)))
        .await;
}

// Real time on purpose: the stub is a real process, and a paused clock never lets its I/O finish.
#[tokio::test]
async fn a_scheduled_send_with_a_shake_in_flight_delivers_within_the_bound() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    shake_in_flight(&fx).await;
    let started = tokio::time::Instant::now();

    let delivery = fx
        .agent
        .send_checklist_item_steered("<turn/>".to_string())
        .await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, ["<turn/>"]);
    let waited = started.elapsed();
    assert!(waited >= Duration::from_millis(SCHEDULED_SHAKE_WAIT_MS));
    assert!(
        waited < Duration::from_millis(SHAKE_PROMPT_WAIT_MS),
        "a scheduled send must not wait the user's full shake wait, waited {waited:?}"
    );
    fx.finish().await;
}

#[tokio::test]
async fn a_user_prompt_keeps_waiting_for_a_shake_until_it_finishes() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    shake_in_flight(&fx).await;
    let agent = fx.agent.clone();
    let send = tokio::spawn(async move { agent.send("hi".to_string(), None).await });
    // Longer than the bound a scheduled send gives up at.
    tokio::time::sleep(Duration::from_millis(SCHEDULED_SHAKE_WAIT_MS + 500)).await;
    assert!(
        prompts(&fx).await.is_empty(),
        "a user prompt must still wait for the shake past the scheduled bound"
    );

    fx.agent.with_token_guard_state(|s| s.finish_shake()).await;

    send.await.unwrap().unwrap();
    assert_eq!(prompts(&fx).await.len(), 1);
    fx.finish().await;
}

#[tokio::test]
async fn checklist_item_is_held_while_paused() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.pause.hold_for_test(Vec::new());

    let delivery = fx.agent.send_checklist_item("<turn/>".to_string()).await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Held);
    assert!(prompts(&fx).await.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn checklist_item_is_queued_while_busy() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        queue_prompts: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.status = SessionStatus::Working;

    let delivery = fx.agent.send_checklist_item("<turn/>".to_string()).await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Queued);
    fx.finish().await;
}

#[tokio::test]
async fn checklist_item_is_sent_undecorated_when_idle() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;

    let delivery = fx.agent.send_checklist_item("<turn/>".to_string()).await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, ["<turn/>"]);
    fx.finish().await;
}

#[tokio::test]
async fn checklist_item_does_not_consume_a_notice() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.pending_agent_notice = vec!["Handoff failed: boom".to_string()];
    fx.agent.state.lock().await.checklist_line_due = true;

    fx.agent
        .send_checklist_item("<turn/>".to_string())
        .await
        .unwrap();

    let state = fx.agent.state.lock().await;
    assert_eq!(state.pending_agent_notice, ["Handoff failed: boom"]);
    assert!(state.checklist_line_due);
    drop(state);
    assert_eq!(prompts(&fx).await, ["<turn/>"]);
    fx.finish().await;
}

#[tokio::test]
async fn send_session_message_behaviour_unchanged() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;

    let delivery = fx.agent.send_session_message("<env/>".to_string()).await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, ["<env/>"]);
    fx.finish().await;
}

pub(super) async fn prompt_behaviours(
    fx: &crate::session::agent::pause_subagents::fixture::Fixture,
) -> Vec<Option<String>> {
    fx.rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["streamingBehavior"].as_str().map(str::to_string))
        .collect()
}

#[tokio::test]
async fn send_session_message_steers_a_busy_target() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    for status in [SessionStatus::Working, SessionStatus::NeedsYou] {
        let fx = fixture_with(Stub {
            queue_prompts: true,
            ..Stub::default()
        })
        .await;
        fx.agent.state.lock().await.status = status;

        let delivery = fx.agent.send_session_message("<env/>".to_string()).await;

        assert_eq!(delivery.unwrap(), MessageDelivery::Queued, "{status:?}");
        assert_eq!(prompts(&fx).await, ["<env/>"]);
        assert_eq!(
            prompt_behaviours(&fx).await,
            [Some("steer".to_string())],
            "{status:?}"
        );
        fx.finish().await;
    }
}

#[tokio::test]
async fn send_session_message_to_a_non_working_target_is_a_plain_prompt() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    for status in [SessionStatus::Idle, SessionStatus::Stopped] {
        let fx = fixture_with(Stub::default()).await;
        fx.agent.state.lock().await.status = status;

        let delivery = fx.agent.send_session_message("<env/>".to_string()).await;

        assert_eq!(delivery.unwrap(), MessageDelivery::Sent, "{status:?}");
        assert_eq!(prompt_behaviours(&fx).await, [None], "{status:?}");
        fx.finish().await;
    }
}

#[tokio::test]
async fn send_session_message_to_an_idle_target_is_a_plain_prompt() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;

    fx.agent
        .send_session_message("<env/>".to_string())
        .await
        .unwrap();

    assert_eq!(prompt_behaviours(&fx).await, [None]);
    fx.finish().await;
}

#[tokio::test]
async fn checklist_item_to_a_busy_target_stays_a_follow_up() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        queue_prompts: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.status = SessionStatus::Working;

    fx.agent
        .send_checklist_item("<turn/>".to_string())
        .await
        .unwrap();

    assert_eq!(prompt_behaviours(&fx).await, [Some("followUp".to_string())]);
    fx.finish().await;
}

#[tokio::test]
async fn a_steered_checklist_item_interrupts_a_busy_target_and_is_not_reported_queued() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        queue_prompts: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.status = SessionStatus::Working;

    let delivery = fx
        .agent
        .send_checklist_item_steered("<turn/>".to_string())
        .await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, ["<turn/>"]);
    assert_eq!(prompt_behaviours(&fx).await, [Some("steer".to_string())]);
    fx.finish().await;
}

#[tokio::test]
async fn a_steered_checklist_item_to_an_idle_target_is_a_plain_undecorated_prompt() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.pending_agent_notice = vec!["Handoff failed: boom".to_string()];

    let delivery = fx
        .agent
        .send_checklist_item_steered("<turn/>".to_string())
        .await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, ["<turn/>"]);
    assert_eq!(prompt_behaviours(&fx).await, [None]);
    assert_eq!(
        fx.agent.state.lock().await.pending_agent_notice,
        ["Handoff failed: boom"]
    );
    fx.finish().await;
}

#[tokio::test]
async fn a_steered_checklist_item_is_held_while_paused() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.pause.hold_for_test(Vec::new());

    let delivery = fx
        .agent
        .send_checklist_item_steered("<turn/>".to_string())
        .await;

    assert_eq!(delivery.unwrap(), MessageDelivery::Held);
    assert!(prompts(&fx).await.is_empty());
    fx.finish().await;
}

#[tokio::test]
async fn a_steered_checklist_item_notes_the_send_for_the_idle_reaper() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    for status in [SessionStatus::Idle, SessionStatus::Working] {
        let fx = fixture_with(Stub {
            queue_prompts: true,
            ..Stub::default()
        })
        .await;
        fx.agent.state.lock().await.status = status;
        assert_eq!(fx.agent.last_activity_ms().await, None, "{status:?}");

        fx.agent
            .send_checklist_item_steered("<turn/>".to_string())
            .await
            .unwrap();

        assert!(fx.agent.last_activity_ms().await.is_some(), "{status:?}");
        fx.finish().await;
    }
}

#[tokio::test]
async fn a_steered_checklist_item_wakes_an_idle_stopped_target_first() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    {
        let mut state = fx.agent.state.lock().await;
        state.status = SessionStatus::Stopped;
        state.stop_reason = Some(crate::session::agent::status::idle_stop::REASON);
    }

    // The scratch Session's worktree is missing, so the start attempt fails with that code, where
    // a send that never tried to start would fail with `agent-not-running`.
    let err = fx
        .agent
        .send_checklist_item_steered("<turn/>".to_string())
        .await
        .unwrap_err();

    assert_eq!(err.code, "worktree-missing");
    fx.finish().await;
}

#[tokio::test]
async fn a_held_session_message_drains_as_a_follow_up_on_resume() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub {
        queue_prompts: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    fx.agent.state.lock().await.pause.hold_for_test(Vec::new());
    let held = fx.agent.send_session_message("<env/>".to_string()).await;
    assert_eq!(held.unwrap(), MessageDelivery::Held);

    fx.agent.resume().await.unwrap();

    assert_eq!(prompts(&fx).await, ["<env/>"]);
    assert_eq!(prompt_behaviours(&fx).await, [Some("followUp".to_string())]);
    fx.finish().await;
}

#[tokio::test]
async fn a_send_waits_while_a_director_launch_settles_its_mcp_tools() {
    use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};
    let fx = fixture_with(Stub::default()).await;
    fx.agent
        .state
        .lock()
        .await
        .working_mode
        .set_settling_mcp(true);
    let agent = fx.agent.clone();
    let send = tokio::spawn(async move { agent.send_session_message("<env/>".to_string()).await });
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    assert!(
        prompts(&fx).await.is_empty(),
        "the first prompt must not reach a process the launch may still relaunch"
    );

    fx.agent
        .state
        .lock()
        .await
        .working_mode
        .set_settling_mcp(false);

    assert_eq!(send.await.unwrap().unwrap(), MessageDelivery::Sent);
    assert_eq!(prompts(&fx).await, ["<env/>"]);
    fx.finish().await;
}
