// The two idle-stop paths that talk to OMP or wait on another task: the settle probe the reaper runs
// before stopping, and the wake a message performs when it meets an idle stop.
use std::future::Future;
use std::time::Duration;

use super::*;
use crate::session::agent::pause_subagents::fixture::{fixture_with, Fixture, Stub};

async fn probe(stub: Stub<'_>) -> bool {
    let fx = fixture_with(stub).await;
    let settled = fx.agent.settle_probe().await;
    fx.finish().await;
    settled
}

#[tokio::test]
async fn the_probe_passes_only_when_omp_reports_settled() {
    assert!(
        probe(Stub {
            settled: Some(true),
            ..Stub::default()
        })
        .await
    );
}

#[tokio::test]
async fn an_agent_that_is_not_settled_is_not_stopped() {
    assert!(
        !probe(Stub {
            settled: Some(false),
            ..Stub::default()
        })
        .await
    );
}

#[tokio::test]
async fn an_answer_without_is_settled_counts_as_not_settled() {
    assert!(!probe(Stub::default()).await);
}

#[tokio::test]
async fn a_refused_probe_counts_as_not_settled() {
    assert!(
        !probe(Stub {
            settled: Some(true),
            fail_once: Some("get_state"),
            ..Stub::default()
        })
        .await
    );
}

#[tokio::test]
async fn an_agent_with_no_process_is_not_settled() {
    assert!(
        !probe(Stub {
            stopped: true,
            settled: Some(true),
            ..Stub::default()
        })
        .await
    );
}

// Waits out the real 3 s probe budget: the stub holds its answer, and a stop must not wait on a
// busy agent.
#[tokio::test]
async fn a_probe_that_gets_no_answer_in_time_counts_as_not_settled() {
    assert!(
        !probe(Stub {
            settled: Some(true),
            gated: Some("get_state"),
            ..Stub::default()
        })
        .await
    );
}

/// Ends the idle stop in progress the way `mark_idle_stopped` does, leaving the given outcome.
async fn end_stop(fx: &Fixture, status: SessionStatus, reason: Option<&'static str>) {
    let finished = {
        let mut state = fx.agent.state.lock().await;
        state.idle_stop.stopping = false;
        state.status = status;
        state.stop_reason = reason;
        state.idle_stop.finished.clone()
    };
    finished.notify_waiters();
}

async fn within<T>(work: impl Future<Output = T>) -> T {
    tokio::time::timeout(Duration::from_secs(30), work)
        .await
        .expect("the wake never came")
}

#[tokio::test]
async fn a_send_with_no_idle_stop_in_progress_starts_nothing() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;

    // A start would fail with `worktree-missing`, so `Ok` shows none was attempted.
    assert!(fx.agent.wake_after_idle_stop().await.is_ok());
    fx.finish().await;
}

#[tokio::test]
async fn a_send_that_meets_an_idle_stop_waits_then_starts_the_agent_again() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.idle_stop.stopping = true;
    let agent = fx.agent.clone();
    let wake = tokio::spawn(async move { agent.wake_after_idle_stop().await });
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
    assert!(!wake.is_finished(), "it must wait for the stop to end");

    end_stop(&fx, SessionStatus::Stopped, Some(REASON)).await;

    // The scratch Session's worktree is missing, so a start attempt fails with that code.
    let err = within(wake).await.unwrap().unwrap_err();
    assert_eq!(err.code, "worktree-missing");
    fx.finish().await;
}

#[tokio::test]
async fn a_stop_that_ended_for_another_reason_is_not_restarted() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    fx.agent.state.lock().await.idle_stop.stopping = true;
    let agent = fx.agent.clone();
    let wake = tokio::spawn(async move { agent.wake_after_idle_stop().await });

    end_stop(&fx, SessionStatus::Stopped, Some("agent-exited")).await;

    assert!(within(wake).await.unwrap().is_ok());
    fx.finish().await;
}

#[tokio::test]
async fn a_message_sent_during_an_idle_stop_that_lost_the_race_is_delivered() {
    let fx = fixture_with(Stub::default()).await;
    fx.agent.state.lock().await.idle_stop.stopping = true;
    let agent = fx.agent.clone();
    let send = tokio::spawn(async move { agent.send_session_message("<env/>".to_string()).await });
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
    assert!(
        fx.rpcs().await.iter().all(|cmd| cmd["type"] != "prompt"),
        "nothing may be written to a closing process"
    );

    // The agent came back before the stop landed, so its process is still live.
    end_stop(&fx, SessionStatus::Idle, None).await;

    let delivery = within(send).await.unwrap();
    assert_eq!(
        delivery.unwrap(),
        crate::session::agent::MessageDelivery::Sent
    );
    let prompts: Vec<String> = fx
        .rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(prompts, ["<env/>"]);
    fx.finish().await;
}

/// A Session whose agent has no process, stopped for `reason`, the state a finished stop leaves.
async fn stopped_fixture(reason: Option<&'static str>) -> Fixture {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    {
        let mut state = fx.agent.state.lock().await;
        state.status = SessionStatus::Stopped;
        state.stop_reason = reason;
    }
    fx
}

async fn steered_send(fx: &Fixture) -> Result<serde_json::Value, crate::session::AgentError> {
    within(
        fx.agent.send_unheld_with(
            "<env/>".to_string(),
            None,
            false,
            false,
            true,
            crate::omp::token_guard::shake::SHAKE_PROMPT_WAIT_MS,
        ),
    )
    .await
}

#[tokio::test]
async fn an_agent_an_idle_stop_ended_is_still_found_with_no_process() {
    let fx = stopped_fixture(Some(REASON)).await;

    let found = fx
        .manager
        .get_agent(&fx.agent.session_id)
        .expect("the agent object outlives an idle stop");
    assert!(Arc::ptr_eq(&found, &fx.agent));
    let state = found.state.lock().await;
    assert!(state.process.is_none());
    assert!(!state.idle_stop.stopping);
    assert_eq!(state.stop_reason, Some(REASON));
    drop(state);
    fx.finish().await;
}

#[tokio::test]
async fn a_send_to_an_agent_an_idle_stop_already_ended_starts_it_first() {
    let fx = stopped_fixture(Some(REASON)).await;

    // The scratch Session's worktree is missing, so a start attempt fails with that code, where a
    // send that never tried to start would fail with `agent-not-running`.
    let err = steered_send(&fx).await.unwrap_err();
    assert_eq!(err.code, "worktree-missing");
    fx.finish().await;
}

#[tokio::test]
async fn a_send_to_an_agent_stopped_for_another_reason_does_not_start_it() {
    for reason in [
        None,
        Some("agent-exited"),
        Some("start-failed"),
        Some("not-started"),
    ] {
        let fx = stopped_fixture(reason).await;

        let err = steered_send(&fx).await.unwrap_err();

        assert_eq!(err.code, "agent-not-running", "{reason:?}");
        fx.finish().await;
    }
}
