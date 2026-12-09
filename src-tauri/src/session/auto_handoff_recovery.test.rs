// Where a failed handoff stops, what it undoes and who is told, with a recorded fake in place of the agent.
use std::sync::Mutex;

use super::{run, HandoffSteps, Outcome, Phase, Resumed};
use crate::session::agent::AgentError;
use crate::session::auto_handoff::State;

#[derive(Default)]
struct Steps {
    calls: Mutex<Vec<String>>,
    events: Mutex<Vec<(Phase, Option<String>)>>,
    fail: Vec<&'static str>,
    /// The launch got as far as the new Conversation, so `resume_old` finds it live.
    new_is_live: bool,
}

impl Steps {
    fn failing(at: &[&'static str]) -> Self {
        Self {
            fail: at.to_vec(),
            ..Self::default()
        }
    }

    fn step(&self, call: &'static str) -> Result<(), AgentError> {
        self.calls.lock().unwrap().push(call.to_string());
        if self.fail.contains(&call) {
            Err(AgentError::new(call, format!("{call} refused")))
        } else {
            Ok(())
        }
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }

    fn notice(&self) -> Option<String> {
        self.calls()
            .into_iter()
            .find_map(|c| c.strip_prefix("notify:").map(str::to_string))
    }

    fn kinds(&self) -> Vec<String> {
        self.calls()
            .into_iter()
            .map(|c| c.split(':').next().unwrap().to_string())
            .collect()
    }

    fn events(&self) -> Vec<(Phase, Option<String>)> {
        self.events.lock().unwrap().clone()
    }
}

impl HandoffSteps for Steps {
    async fn write_summary(&self, _forced: bool) -> Result<String, AgentError> {
        self.step("summary")?;
        Ok("Goal: ship it".to_string())
    }
    async fn cancel_subagents(&self) {
        let _ = self.step("cancel");
    }
    async fn stop_own_process(&self) -> Result<(), AgentError> {
        self.step("stop")
    }
    async fn launch_new(&self, _first_turn: String) -> Result<(), AgentError> {
        self.step("launch")
    }
    async fn resume_old(&self) -> Result<Resumed, AgentError> {
        self.step("resume").map(|()| {
            if self.new_is_live {
                Resumed::New
            } else {
                Resumed::Old
            }
        })
    }
    async fn notify_failed(&self, reason: String) {
        self.calls.lock().unwrap().push(format!("notify:{reason}"));
    }
    fn emit(&self, phase: Phase, _forced: bool, reason: Option<String>) {
        self.events.lock().unwrap().push((phase, reason));
    }
}

fn failed_reason(outcome: &Outcome) -> &str {
    match outcome {
        Outcome::Failed(reason) => reason,
        other => panic!("expected a failure, got {other:?}"),
    }
}

#[tokio::test]
async fn a_stop_that_never_lands_fails_the_run_before_any_launch() {
    let steps = Steps::failing(&["stop"]);
    let state = Mutex::new(State::default());

    let outcome = run(&state, &steps, false).await;

    assert!(
        failed_reason(&outcome).contains("stop refused"),
        "{outcome:?}"
    );
    assert_eq!(steps.kinds(), ["summary", "cancel", "stop", "notify"]);
    let last = steps.events().pop().unwrap();
    assert_eq!(last.0, Phase::Failed);
    assert!(last.1.unwrap().contains("stop refused"));
}

#[tokio::test]
async fn a_launch_failure_after_the_stop_resumes_the_old_conversation_then_tells_the_agent() {
    let steps = Steps::failing(&["launch"]);
    let state = Mutex::new(State::default());

    let outcome = run(&state, &steps, false).await;

    assert!(
        failed_reason(&outcome).contains("launch refused"),
        "{outcome:?}"
    );
    assert_eq!(
        steps.kinds(),
        ["summary", "cancel", "stop", "launch", "resume", "notify"]
    );
    assert!(steps.notice().unwrap().contains("launch refused"));
    let phases: Vec<Phase> = steps.events().iter().map(|e| e.0).collect();
    assert_eq!(phases, [Phase::Started, Phase::Failed]);
}

#[tokio::test]
async fn when_the_old_conversation_cannot_be_resumed_the_reason_says_to_restart_the_session() {
    let steps = Steps::failing(&["launch", "resume"]);
    let state = Mutex::new(State::default());

    let outcome = run(&state, &steps, false).await;

    let reason = failed_reason(&outcome).to_lowercase();
    assert!(reason.contains("restart the session"), "{reason}");
    assert_eq!(
        steps.kinds(),
        ["summary", "cancel", "stop", "launch", "resume"],
        "nothing is running to tell"
    );
    let event = steps.events().pop().unwrap();
    assert_eq!(event.0, Phase::Failed);
    assert!(event
        .1
        .unwrap()
        .to_lowercase()
        .contains("restart the session"));
}

#[tokio::test]
async fn a_failed_summary_tells_the_agent_and_stops_nothing() {
    let steps = Steps::failing(&["summary"]);
    let state = Mutex::new(State::default());

    let outcome = run(&state, &steps, false).await;

    assert!(
        failed_reason(&outcome).contains("summary refused"),
        "{outcome:?}"
    );
    assert_eq!(steps.kinds(), ["summary", "notify"]);
    assert!(steps.notice().unwrap().contains("summary refused"));
}

#[tokio::test]
async fn a_successful_handoff_neither_resumes_nor_tells_the_agent_of_a_failure() {
    let steps = Steps::default();
    let state = Mutex::new(State::default());

    assert_eq!(run(&state, &steps, false).await, Outcome::Done);

    assert_eq!(steps.kinds(), ["summary", "cancel", "stop", "launch"]);
}

#[tokio::test]
async fn after_a_relaunch_of_the_old_conversation_only_a_manual_hand_off_can_try_again() {
    for failing in [vec!["launch"], vec!["launch", "resume"], vec!["stop"]] {
        let steps = Steps::failing(&failing);
        let state = Mutex::new(State::default());

        run(&state, &steps, false).await;

        let mut state = state.lock().unwrap();
        assert!(state.failed, "{failing:?}");
        assert!(!state.begin(), "no automatic retry after {failing:?}");
        assert!(
            state.begin_manual(),
            "Hand off now stays open after {failing:?}"
        );
    }
}

#[tokio::test]
async fn a_launch_that_failed_after_the_new_conversation_started_is_told_apart_and_still_notified() {
    let steps = Steps {
        new_is_live: true,
        ..Steps::failing(&["launch"])
    };
    let state = Mutex::new(State::default());

    let outcome = run(&state, &steps, false).await;

    match &outcome {
        Outcome::FailedInNewConversation(reason) => assert!(reason.contains("launch refused")),
        other => panic!("expected a failure in the new Conversation, got {other:?}"),
    }
    assert!(steps.notice().unwrap().contains("launch refused"));
    assert!(
        state.lock().unwrap().failed,
        "the old Conversation's guard is released as failed"
    );
    assert_eq!(steps.events().pop().unwrap().0, Phase::Failed);
}

#[tokio::test]
async fn a_launch_failure_that_brought_the_old_conversation_back_is_not_a_new_conversation_failure() {
    let steps = Steps::failing(&["launch"]);
    let state = Mutex::new(State::default());

    let outcome = run(&state, &steps, false).await;

    assert!(matches!(outcome, Outcome::Failed(_)), "{outcome:?}");
}
