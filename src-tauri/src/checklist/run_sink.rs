// Where a scheduled run goes and what the scheduler records about it. The sink starts the turn; the
// scheduler only learns whether it was `Sent`, `Held` or `Failed`, stamps that once and never
// retries, so a step that cannot run is Missed instead of tried again on every pass.

use std::future::Future;

use super::model::ChecklistFile;
use super::ops::ChecklistError;
use super::store::{ChecklistStore, LiveSession};
use super::timers::{stamp_run_failed, stamp_run_fired};
use crate::session::agent::status::idle_stop::REASON as IDLE_STOP_REASON;
use crate::session::SessionStatus;

/// What the sink did with one scheduled run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunOutcome {
    /// The turn was delivered to the agent.
    Sent,
    /// The Session is paused and holds the turn; the step still counts as run.
    Held,
    /// No turn was started. The step is Missed.
    Failed,
}

/// Starts the turn for a scheduled step. Called outside the store lock.
pub trait RunSink: Send + Sync + 'static {
    fn run(
        &self,
        session_id: &str,
        checklist_id: &str,
        item_id: &str,
        rev: u64,
    ) -> impl Future<Output = RunOutcome> + Send;
}

/// Whether a Session's agent can take a scheduled turn: any live agent, and an agent that an idle
/// stop left stopped (the send wakes it). An archived Session, or an agent stopped for any other
/// reason (it exited, never started, its worktree is gone), never runs a step.
pub fn agent_may_run(status: SessionStatus, stop_reason: Option<&str>, archived: bool) -> bool {
    if archived {
        return false;
    }
    status != SessionStatus::Stopped || stop_reason == Some(IDLE_STOP_REASON)
}

/// Records an outcome. A step that was sent or held counts as run; a failed one is Missed.
pub fn settle(
    file: &mut ChecklistFile,
    checklist_id: &str,
    item_id: &str,
    outcome: RunOutcome,
    now_ms: i64,
) {
    match outcome {
        RunOutcome::Sent | RunOutcome::Held => stamp_run_fired(file, checklist_id, item_id, now_ms),
        RunOutcome::Failed => stamp_run_failed(file, checklist_id, item_id, now_ms),
    }
}

/// Hands one ripe step to the sink and stamps the outcome in its own store write. A Session that
/// was deleted while the turn was being sent has nothing left to stamp, so a write error is not
/// the scheduler's to report; the outcome still goes back to the caller.
pub async fn dispatch(
    store: &ChecklistStore,
    live: &LiveSession,
    sink: &impl RunSink,
    checklist_id: &str,
    item_id: &str,
    rev: u64,
    now_ms: i64,
) -> RunOutcome {
    let outcome = sink.run(live.id(), checklist_id, item_id, rev).await;
    let stamped = store
        .apply(live, |file| -> Result<(), ChecklistError> {
            settle(file, checklist_id, item_id, outcome, now_ms);
            Ok(())
        })
        .await;
    drop(stamped);
    outcome
}

#[cfg(test)]
#[path = "run_sink.test.rs"]
mod tests;
