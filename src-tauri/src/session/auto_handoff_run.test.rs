// The handoff sequence: summary first, then cancel, then stop, then launch; a failed summary stops
// nothing. A recorded fake stands in for the agent so order, scope and the events are observable
// without a process.
use std::sync::Mutex;

use serde_json::json;
use tokio::sync::Notify;

use super::{event_payload, run, HandoffSteps, Outcome, Phase, Resumed};
use crate::session::agent::AgentError;
use crate::session::auto_handoff::State;

#[derive(Default)]
struct Fake {
    calls: Mutex<Vec<String>>,
    events: Mutex<Vec<(Phase, bool, Option<String>)>>,
    summary: Option<&'static str>,
    launch_fails: bool,
    /// When set, the summary waits for the test, so a second trigger can arrive mid-handoff.
    gate: Option<Notify>,
}

impl Fake {
    fn ok() -> Self {
        Self {
            summary: Some("Goal: ship it\nNext: run tests"),
            ..Self::default()
        }
    }
    fn log(&self, call: &str) {
        self.calls.lock().unwrap().push(call.to_string());
    }
    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
    fn phases(&self) -> Vec<(Phase, bool)> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .map(|(phase, forced, _)| (*phase, *forced))
            .collect()
    }
}

impl HandoffSteps for Fake {
    async fn write_summary(&self, forced: bool) -> Result<String, AgentError> {
        self.log(&format!("summary(forced={forced})"));
        if let Some(gate) = &self.gate {
            gate.notified().await;
        }
        self.summary
            .map(str::to_string)
            .ok_or_else(|| AgentError::new("handoff-empty", "no summary".to_string()))
    }
    async fn cancel_subagents(&self) {
        self.log("cancel");
    }
    async fn stop_own_process(&self) -> Result<(), AgentError> {
        self.log("stop");
        Ok(())
    }
    async fn launch_new(&self, first_turn: String) -> Result<(), AgentError> {
        self.log(&format!("launch:{first_turn}"));
        if self.launch_fails {
            return Err(AgentError::new("start-failed", "no worktree".to_string()));
        }
        Ok(())
    }
    async fn resume_old(&self) -> Result<Resumed, AgentError> {
        self.log("resume");
        Ok(Resumed::Old)
    }
    async fn notify_failed(&self, _reason: String) {
        self.log("notify");
    }
    fn emit(&self, phase: Phase, forced: bool, reason: Option<String>) {
        self.events.lock().unwrap().push((phase, forced, reason));
    }
}

fn names(calls: &[String]) -> Vec<&str> {
    calls
        .iter()
        .map(|call| call.split([':', '(']).next().unwrap())
        .collect()
}

#[tokio::test]
async fn the_summary_is_written_before_anything_is_cancelled_stopped_or_launched() {
    let state = Mutex::new(State::default());
    let fake = Fake::ok();
    assert_eq!(run(&state, &fake, false).await, Outcome::Done);
    assert_eq!(
        names(&fake.calls()),
        ["summary", "cancel", "stop", "launch"],
        "{:?}",
        fake.calls()
    );
}

#[tokio::test]
async fn the_new_conversations_first_turn_is_the_summary_then_continue() {
    let state = Mutex::new(State::default());
    let fake = Fake::ok();
    run(&state, &fake, false).await;
    let launch = fake.calls().pop().unwrap();
    let text = launch.strip_prefix("launch:").unwrap();
    assert!(text.starts_with("Goal: ship it\nNext: run tests"), "{text}");
    assert!(text.trim_end().ends_with("continue"), "{text}");
    assert!(
        !text.contains("forced"),
        "a tool-driven handoff is not marked forced: {text}"
    );
}

#[tokio::test]
async fn a_forced_handoff_asks_for_a_forced_summary_and_marks_it() {
    let state = Mutex::new(State::default());
    let fake = Fake::ok();
    run(&state, &fake, true).await;
    let calls = fake.calls();
    assert_eq!(calls[0], "summary(forced=true)");
    assert!(calls[3].contains("forced"), "{}", calls[3]);
    assert_eq!(fake.phases(), [(Phase::Started, true), (Phase::Done, true)]);
}

#[tokio::test]
async fn a_failed_summary_cancels_and_stops_nothing_and_reports_why() {
    let state = Mutex::new(State::default());
    let fake = Fake::default();
    let outcome = run(&state, &fake, true).await;
    assert!(
        matches!(&outcome, Outcome::Failed(reason) if reason.contains("no summary")),
        "{outcome:?}"
    );
    assert_eq!(names(&fake.calls()), ["summary", "notify"]);
    let events = fake.events.lock().unwrap().clone();
    assert_eq!(events.last().unwrap().0, Phase::Failed);
    assert!(events
        .last()
        .unwrap()
        .2
        .as_deref()
        .unwrap()
        .contains("no summary"));
}

#[tokio::test]
async fn a_failed_summary_stands_automatic_handoff_down_for_the_conversation() {
    let state = Mutex::new(State::default());
    run(&state, &Fake::default(), false).await;
    assert!(state.lock().unwrap().failed);
    let again = Fake::ok();
    assert_eq!(run(&state, &again, false).await, Outcome::Skipped);
    assert!(again.calls().is_empty());
}

#[tokio::test]
async fn a_failed_launch_is_reported_and_marks_the_conversation_failed() {
    let state = Mutex::new(State::default());
    let fake = Fake {
        launch_fails: true,
        ..Fake::ok()
    };
    let outcome = run(&state, &fake, false).await;
    assert!(matches!(outcome, Outcome::Failed(_)), "{outcome:?}");
    assert_eq!(fake.phases().last().unwrap().0, Phase::Failed);
    assert!(state.lock().unwrap().failed);
    assert_eq!(
        names(&fake.calls()),
        ["summary", "cancel", "stop", "launch", "resume", "notify"]
    );
}

#[tokio::test]
async fn a_second_trigger_during_a_handoff_is_a_no_op() {
    let state = Mutex::new(State::default());
    let fake = Fake {
        gate: Some(Notify::new()),
        ..Fake::ok()
    };
    let first = run(&state, &fake, true);
    let second = async {
        // The first run has claimed the Conversation once it is parked on the gated summary.
        tokio::task::yield_now().await;
        let outcome = run(&state, &fake, false).await;
        fake.gate.as_ref().unwrap().notify_one();
        outcome
    };
    let (first, second) = tokio::join!(first, second);
    assert_eq!(first, Outcome::Done);
    assert_eq!(second, Outcome::Skipped);
    assert_eq!(
        names(&fake.calls()),
        ["summary", "cancel", "stop", "launch"]
    );
}

#[tokio::test]
async fn a_finished_handoff_blocks_a_second_in_the_same_conversation() {
    let state = Mutex::new(State::default());
    run(&state, &Fake::ok(), false).await;
    let again = Fake::ok();
    assert_eq!(run(&state, &again, true).await, Outcome::Skipped);
    assert!(again.calls().is_empty());
}

#[tokio::test]
async fn events_run_started_then_done_carrying_the_forced_flag() {
    let state = Mutex::new(State::default());
    let fake = Fake::ok();
    run(&state, &fake, false).await;
    assert_eq!(
        fake.phases(),
        [(Phase::Started, false), (Phase::Done, false)]
    );
}

#[test]
fn the_event_payload_has_the_wire_shape_the_renderer_reads() {
    let failed = event_payload("s1", "c1", Phase::Failed, true, Some("no summary"));
    assert_eq!(
        failed,
        json!({ "sessionId": "s1", "conversationId": "c1", "phase": "failed", "forced": true, "reason": "no summary" })
    );
    let notified = event_payload("s1", "c1", Phase::Notified, false, None);
    assert_eq!(notified["phase"], "notified");
    assert!(notified.get("reason").is_none(), "{notified}");
    for (phase, name) in [(Phase::Started, "started"), (Phase::Done, "done")] {
        assert_eq!(event_payload("s", "c", phase, false, None)["phase"], name);
    }
}
