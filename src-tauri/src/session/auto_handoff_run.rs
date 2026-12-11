// The handoff sequence (#2670): summary first, then cancel, stop and launch. The agent supplies the
// steps through `HandoffSteps`; this owns their order, the one-handoff claim and the events.

use std::future::Future;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};

use super::agent::AgentError;
use super::auto_handoff::{first_turn_text, forced_summary, State};

/// Where an automatic handoff is, as the renderer sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Notified,
    Started,
    Done,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Done,
    Failed(String),
    /// Failed, but the launch got as far as the new Conversation, which is live and needs a fresh state.
    FailedInNewConversation(String),
    /// Another handoff already claimed this Conversation.
    Skipped,
}

/// Which Conversation is running after a failed launch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resumed {
    Old,
    New,
}

struct Failure {
    reason: String,
    in_new_conversation: bool,
}

impl Failure {
    fn old(reason: String) -> Self {
        Self {
            reason,
            in_new_conversation: false,
        }
    }
}

/// The side effects of a handoff; the futures are `Send` so a spawned task can drive `run`.
pub trait HandoffSteps: Sync {
    fn write_summary(
        &self,
        forced: bool,
    ) -> impl Future<Output = Result<String, AgentError>> + Send;
    fn cancel_subagents(&self) -> impl Future<Output = ()> + Send;
    fn stop_own_process(&self) -> impl Future<Output = Result<(), AgentError>> + Send;
    fn launch_new(&self, first_turn: String)
        -> impl Future<Output = Result<(), AgentError>> + Send;
    /// Brings the old Conversation back after a failed launch left the Session stopped, or reports
    /// that the launch had already reached the new Conversation, which is live.
    fn resume_old(&self) -> impl Future<Output = Result<Resumed, AgentError>> + Send;
    /// Tells the agent, on its next prompt, that the handoff failed.
    fn notify_failed(&self, reason: String) -> impl Future<Output = ()> + Send;
    fn emit(&self, phase: Phase, forced: bool, reason: Option<String>);
}

/// Runs one handoff. A failed summary or stop leaves the old Conversation as it was; a failed launch
/// relaunches the old Conversation, because the stop already took its process away.
pub async fn run<S: HandoffSteps>(state: &Mutex<State>, steps: &S, forced: bool) -> Outcome {
    if !state.lock().unwrap().begin() {
        return Outcome::Skipped;
    }
    steps.emit(Phase::Started, forced, None);
    match sequence(steps, forced).await {
        Ok(()) => {
            state.lock().unwrap().finish_ok();
            steps.emit(Phase::Done, forced, None);
            Outcome::Done
        }
        Err(failure) => {
            state.lock().unwrap().finish_failed();
            steps.emit(Phase::Failed, forced, Some(failure.reason.clone()));
            if failure.in_new_conversation {
                Outcome::FailedInNewConversation(failure.reason)
            } else {
                Outcome::Failed(failure.reason)
            }
        }
    }
}

/// `Err` carries the reason shown to the developer; the agent is told unless nothing is running.
async fn sequence<S: HandoffSteps>(steps: &S, forced: bool) -> Result<(), Failure> {
    let summary = match steps.write_summary(forced).await {
        Ok(summary) => summary,
        Err(error) => return Err(tell_agent(steps, error.to_string(), false).await),
    };
    steps.cancel_subagents().await;
    if let Err(error) = steps.stop_own_process().await {
        return Err(tell_agent(steps, error.to_string(), false).await);
    }
    let Err(launch_error) = steps
        .launch_new(first_turn_text(&forced_summary(&summary, forced)))
        .await
    else {
        return Ok(());
    };
    let reason = launch_error.to_string();
    match steps.resume_old().await {
        Ok(resumed) => Err(tell_agent(steps, reason, resumed == Resumed::New).await),
        Err(_) => Err(Failure::old(format!(
            "{reason} The previous Conversation could not be resumed either; restart the Session."
        ))),
    }
}

async fn tell_agent<S: HandoffSteps>(
    steps: &S,
    reason: String,
    in_new_conversation: bool,
) -> Failure {
    steps.notify_failed(reason.clone()).await;
    Failure {
        reason,
        in_new_conversation,
    }
}

/// The `session:autoHandoff` event body the renderer reads.
pub fn event_payload(
    session_id: &str,
    conversation_id: &str,
    phase: Phase,
    forced: bool,
    reason: Option<&str>,
) -> Value {
    let mut payload = json!({
        "sessionId": session_id,
        "conversationId": conversation_id,
        "phase": phase,
        "forced": forced,
    });
    if let Some(reason) = reason {
        payload["reason"] = json!(reason);
    }
    payload
}

#[cfg(test)]
#[path = "auto_handoff_run.test.rs"]
mod tests;

#[cfg(test)]
#[path = "auto_handoff_recovery.test.rs"]
mod recovery_tests;
