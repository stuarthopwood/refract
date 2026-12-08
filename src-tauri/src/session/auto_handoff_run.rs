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
    /// Another handoff already claimed this Conversation.
    Skipped,
}

/// The side effects of a handoff; the futures are `Send` so a spawned task can drive `run`.
pub trait HandoffSteps: Sync {
    fn write_summary(
        &self,
        forced: bool,
    ) -> impl Future<Output = Result<String, AgentError>> + Send;
    fn cancel_subagents(&self) -> impl Future<Output = ()> + Send;
    fn stop_own_process(&self) -> impl Future<Output = ()> + Send;
    fn launch_new(&self, first_turn: String)
        -> impl Future<Output = Result<(), AgentError>> + Send;
    fn emit(&self, phase: Phase, forced: bool, reason: Option<String>);
}

/// Runs one handoff. A failed summary leaves the old Conversation untouched; a failed launch is
/// reported after the old process is already stopped, which is why the summary comes first.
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
        Err(error) => {
            let reason = error.to_string();
            state.lock().unwrap().finish_failed();
            steps.emit(Phase::Failed, forced, Some(reason.clone()));
            Outcome::Failed(reason)
        }
    }
}

async fn sequence<S: HandoffSteps>(steps: &S, forced: bool) -> Result<(), AgentError> {
    let summary = steps.write_summary(forced).await?;
    steps.cancel_subagents().await;
    steps.stop_own_process().await;
    steps
        .launch_new(first_turn_text(&forced_summary(&summary, forced)))
        .await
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
