// The quiet test the idle reaper stops on (#846): every in-flight signal must veto the stop, and a
// stop that loses the race writes nothing.
use serde_json::Map;

use super::*;
use crate::session::agent::handoff_queue::{HandoffAction, QueuedHandoff};
use crate::session::agent::{PendingRequest, SessionAgent};
use crate::session::subagents::test_support::{agent_fixture, seed_running_subagent, AgentFixture};

/// An agent that is idle with nothing in flight, so each test adds exactly one blocker.
async fn quiet_fixture() -> AgentFixture {
    let fx = agent_fixture(false).await;
    // Loads the persisted pause first, so a later `hold_for_test` is not overwritten by it.
    fx.agent.ensure_pause_loaded().await;
    fx.agent.state.lock().await.status = SessionStatus::Idle;
    assert!(fx.agent.is_quiet().await, "the baseline must be quiet");
    fx
}

async fn blocks_quiet(mutate: impl FnOnce(&mut AgentState)) -> bool {
    let fx = quiet_fixture().await;
    mutate(&mut *fx.agent.state.lock().await);
    !fx.agent.is_quiet().await
}

fn approval() -> PendingRequest {
    PendingRequest::Approval {
        request_id: "r1".to_string(),
        tool: "bash".to_string(),
        target: "ls".to_string(),
        details: Vec::new(),
        options: Vec::new(),
    }
}

#[tokio::test]
async fn an_idle_agent_with_nothing_in_flight_is_quiet() {
    let fx = quiet_fixture().await;
    assert!(SessionAgent::quiet_locked(&*fx.agent.state.lock().await));
}

#[tokio::test]
async fn a_session_that_is_not_idle_is_not_quiet() {
    for status in [
        SessionStatus::Working,
        SessionStatus::NeedsYou,
        SessionStatus::Stopped,
    ] {
        assert!(
            blocks_quiet(|state| state.status = status).await,
            "status {status:?}"
        );
    }
}

#[tokio::test]
async fn a_pending_approval_or_question_blocks_the_stop() {
    assert!(blocks_quiet(|state| state.pending.push(approval())).await);
    assert!(
        blocks_quiet(|state| state.pending.push(PendingRequest::Question {
            request_id: "q1".to_string(),
            title: "Which?".to_string(),
            message: None,
            options: Vec::new(),
            option_details: None,
            input_kind: "choice",
            secret: false,
        }))
        .await
    );
}

#[tokio::test]
async fn a_queued_follow_up_or_steering_message_blocks_the_stop() {
    assert!(blocks_quiet(|state| state.queue_follow_up.push("next".to_string())).await);
    assert!(blocks_quiet(|state| state.queue_steering.push("steer".to_string())).await);
}

#[tokio::test]
async fn a_queued_handoff_blocks_the_stop() {
    assert!(
        blocks_quiet(|state| {
            state.queued_handoff = Some(QueuedHandoff {
                generation: 1,
                action: HandoffAction::New {
                    prompt: "go".to_string(),
                },
                sender: None,
                asked: false,
            });
        })
        .await
    );
}

#[tokio::test]
async fn a_paused_session_blocks_the_stop() {
    assert!(blocks_quiet(|state| state.pause.hold_for_test(Vec::new())).await);
}

#[tokio::test]
async fn a_stop_already_requested_or_in_progress_blocks_a_second_one() {
    assert!(blocks_quiet(|state| state.stop_requested = true).await);
    assert!(blocks_quiet(|state| state.idle_stop.stopping = true).await);
}

#[tokio::test]
async fn a_prompt_sent_a_moment_ago_blocks_the_stop_before_the_status_shows_it() {
    assert!(blocks_quiet(|state| state.idle_stop.note_send()).await);
}

#[test]
fn a_send_stops_counting_exactly_when_the_grace_period_ends() {
    let state = State {
        last_send_ms: Some(1_000),
        ..State::default()
    };
    assert!(state.sent_recently_at(1_000));
    assert!(state.sent_recently_at(1_000 + SEND_GRACE_MS - 1));
    assert!(!state.sent_recently_at(1_000 + SEND_GRACE_MS));
    assert!(!State::default().sent_recently_at(1_000));
}

#[tokio::test]
async fn a_prompt_sent_longer_ago_than_the_grace_period_no_longer_blocks_the_stop() {
    // The margin is a minute, so no real-clock jitter can bring the send back inside the grace.
    let long_ago = crate::session::cleanup::run::now_ms() - SEND_GRACE_MS - 60_000;
    assert!(!blocks_quiet(|state| state.idle_stop.last_send_ms = Some(long_ago)).await);
}

#[tokio::test]
async fn a_running_subagent_blocks_the_stop() {
    let fx = quiet_fixture().await;
    seed_running_subagent(&fx.agent).await;
    assert!(!fx.agent.is_quiet().await);
}

#[tokio::test]
async fn a_side_chat_question_in_flight_blocks_the_stop() {
    let fx = quiet_fixture().await;
    fx.agent
        .with_side_chat_state(|side_chat| side_chat.mark_running_for_test("topic-1"))
        .await;
    assert!(!fx.agent.is_quiet().await);
}

#[tokio::test]
async fn mark_idle_stopped_writes_nothing_when_something_arrived_first() {
    let fx = quiet_fixture().await;
    fx.agent.state.lock().await.pending.push(approval());

    assert!(!fx.agent.mark_idle_stopped().await);

    let state = fx.agent.state.lock().await;
    assert_eq!(state.status, SessionStatus::Idle);
    assert_eq!(state.stop_reason, None);
    assert!(!state.idle_stop.stopping);
    assert!(!state.stop_requested);
}

#[tokio::test]
async fn mark_idle_stopped_records_the_reason_once() {
    let fx = quiet_fixture().await;

    assert!(fx.agent.mark_idle_stopped().await);
    {
        let state = fx.agent.state.lock().await;
        assert_eq!(state.status, SessionStatus::Stopped);
        assert_eq!(state.stop_reason, Some(REASON));
        assert!(state.idle_stop.stopped_at.is_some());
        assert!(!state.idle_stop.stopping);
    }
    // A Stopped Session is not quiet, so the first recorded reason wins.
    assert!(!fx.agent.mark_idle_stopped().await);
}

#[test]
fn stopped_at_rides_along_only_with_the_idle_timeout_reason() {
    let state = State {
        stopped_at: Some("2026-11-30T00:00:00.000Z".to_string()),
        ..State::default()
    };
    let mut with_reason = Map::new();
    state.insert_wire(&mut with_reason, Some(REASON));
    assert_eq!(with_reason["stoppedAt"], "2026-11-30T00:00:00.000Z");

    for other in [None, Some("agent-exited"), Some("not-started")] {
        let mut map = Map::new();
        state.insert_wire(&mut map, other);
        assert!(map.is_empty(), "reason {other:?}");
    }
}

#[test]
fn an_idle_stop_owns_the_status_while_stopping_and_once_recorded() {
    let mut state = State::default();
    assert!(!state.owns_status(None));
    assert!(!state.owns_status(Some("agent-exited")));
    assert!(state.owns_status(Some(REASON)));
    state.stopping = true;
    assert!(state.owns_status(None));
}
