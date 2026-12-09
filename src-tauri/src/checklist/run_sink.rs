// Where a scheduled run goes and what the scheduler records about it. The sink starts the turn; the
// scheduler only learns whether it was `Sent`, `Held` or `Failed`, stamps that once and never
// retries, so a step that cannot run is Missed instead of tried again on every pass. Whether an
// agent may take the turn is the send path's call (it wakes an idle-stopped agent and refuses the
// rest, FR-019); the sink reports that refusal as `Failed`.

use std::future::Future;

use super::model::ChecklistFile;
use super::ops::ChecklistError;
use super::send_claims::RunKey;
use super::store::{ChecklistStore, LiveSession};
use super::timers::{stamp_run_failed, stamp_run_fired};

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

/// A step whose run is to be started: the revision of the list it was planned from and the instant
/// it waited for.
pub struct ScheduledRun {
    pub checklist_id: String,
    pub item_id: String,
    pub rev: u64,
    pub instant: i64,
}

impl ScheduledRun {
    /// The ledger key of this run in the given Session.
    pub fn key(&self, session_id: &str) -> RunKey {
        (
            session_id.to_string(),
            self.checklist_id.clone(),
            self.item_id.clone(),
            self.instant,
        )
    }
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

/// Sends one ripe step and stamps the outcome in its own write. A send is never cut short: the
/// send path commits the step before it awaits the agent and only undoes that on an error return.
/// If the stamp cannot be written the turn is remembered, so the next pass retries the stamp
/// instead of sending again.
pub async fn dispatch(
    store: &ChecklistStore,
    live: &LiveSession,
    sink: &impl RunSink,
    run: &ScheduledRun,
    now_ms: i64,
) -> RunOutcome {
    let key = run.key(live.id());
    let outcome = match store.claims().unstamped(&key) {
        Some(outcome) => outcome,
        None => {
            let outcome = sink
                .run(live.id(), &run.checklist_id, &run.item_id, run.rev)
                .await;
            store.claims().note_unstamped(key.clone(), outcome);
            outcome
        }
    };
    let stamped = store
        .apply(live, |file| -> Result<(), ChecklistError> {
            settle(file, &run.checklist_id, &run.item_id, outcome, now_ms);
            Ok(())
        })
        .await;
    match stamped {
        Ok(()) => store.claims().settled(&key),
        Err(err) => log::warn!(
            "refract-tauri: could not stamp scheduled run {}/{}: {err:?}",
            run.checklist_id,
            run.item_id
        ),
    }
    outcome
}

#[cfg(test)]
#[path = "run_sink.test.rs"]
mod tests;
