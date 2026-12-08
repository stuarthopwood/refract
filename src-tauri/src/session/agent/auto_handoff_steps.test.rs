// The agent-side steps of an automatic handoff (#2670, FR-007): cancel this Session's subagents without
// pausing it, and stop only this Session's own process. A node stub stands in for omp (see the pause fixture).
use serde_json::json;

use crate::session::agent::pause_subagents::fixture::fixture;

#[tokio::test]
async fn cancelling_for_a_handoff_cancels_every_running_subagent_of_this_session() {
    let fx = fixture(&["alpha", "bravo"], &[]).await;
    fx.agent.cancel_subagents_for_handoff().await;
    assert_eq!(fx.cancel_targets().await, ["alpha", "bravo"]);
    fx.finish().await;
}

#[tokio::test]
async fn cancelling_for_a_handoff_does_not_leave_the_session_paused() {
    let fx = fixture(&["alpha"], &[]).await;
    fx.agent.cancel_subagents_for_handoff().await;
    // A paused Session would hold the new Conversation's first turn.
    assert!(!fx.agent.state.lock().await.pause.is_gating());
    assert!(fx.notices().await.iter().all(|n| !n.starts_with("Pause")));
    fx.finish().await;
}

#[tokio::test]
async fn stopping_for_a_handoff_kills_this_sessions_process_and_no_other() {
    let fx = fixture(&[], &[]).await;
    fx.add_live_session("other").await;
    let own = fx.agent.state.lock().await.process.clone().unwrap();
    let other = fx
        .manager
        .get_or_create_agent("other")
        .state
        .lock()
        .await
        .process
        .clone()
        .unwrap();
    assert_ne!(own.pid(), other.pid());

    // No frame listener runs in the fixture, so the wait for `Stopped` may give up; only the kill is asserted.
    let _ = fx.agent.stop_own_process_for_handoff().await;

    assert!(own
        .request(json!({ "type": "get_state" }), 2_000)
        .await
        .is_err());
    assert!(other
        .request(json!({ "type": "get_state" }), 5_000)
        .await
        .is_ok());
    fx.stop_live_session("other").await;
}
