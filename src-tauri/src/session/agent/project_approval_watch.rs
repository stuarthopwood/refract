// An untrusted launch pins `tools.approval` for the tools the Project's settings files name at
// start, but omp keeps polling those files and applies later edits. The watch runs for one process
// life and ends the Session when the files name a tool the launch did not pin.

use std::path::Path;
use std::sync::{Arc, Weak};
use std::time::Duration;

use tokio::task::JoinError;

use super::{AgentError, SessionAgent};
use crate::omp::process::OmpProcess;
use crate::omp::project_approvals::{Watch, CHANGED};

/// Matches omp's own poll, so no edit reaches omp unseen for longer than it takes omp to apply it.
const POLL: Duration = Duration::from_millis(500);

impl SessionAgent {
    /// Reads the Project's approvals before the launch builds its overlay, so an edit made after
    /// this read is seen. A trusted launch has nothing to watch. A file that cannot be understood
    /// refuses the launch, as the overlay would.
    pub(super) async fn arm_project_approval_watch(
        &self,
        untrusted: bool,
        work_dir: &Path,
        failure_prefix: &str,
    ) -> Result<Option<Watch>, AgentError> {
        if !untrusted {
            return Ok(None);
        }
        match Watch::arm(work_dir).await {
            Ok(watch) => Ok(Some(watch)),
            Err(message) => {
                let detail = format!("{failure_prefix}{message}");
                self.record_start_failure(&detail).await;
                Err(AgentError::new("start-failed", detail))
            }
        }
    }

    /// Polls until the process is no longer this Session's or the Session is dropped. A separate
    /// task supervises the poll: one that dies leaves the Project unwatched, so the process is
    /// killed rather than left running unguarded.
    pub(super) fn watch_project_approvals(&self, proc: &Arc<OmpProcess>, watch: Option<Watch>) {
        let Some(watch) = watch else { return };
        let agent = Arc::downgrade(&self.arc());
        let proc = proc.clone();
        let poll = tokio::spawn(poll_for_drift(agent.clone(), proc.clone(), watch));
        tokio::spawn(async move {
            let Some(notice) = verdict(poll.await) else {
                return;
            };
            let Some(agent) = agent.upgrade() else { return };
            // The poll awaited, so the process may have ended meanwhile.
            if agent.runs(&proc).await {
                // Recorded first, so the exit this kill causes finds the status settled.
                agent.record_start_failure(notice).await;
                // No grace period: omp keeps applying the files it re-reads while it winds down.
                proc.kill().await;
            }
        });
    }

    async fn runs(&self, proc: &Arc<OmpProcess>) -> bool {
        self.state
            .lock()
            .await
            .process
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, proc))
    }
}

/// How the poll ended on its own.
enum Polled {
    /// The process stopped being this Session's, or the Session was dropped.
    Done,
    Drift(&'static str),
}

async fn poll_for_drift(
    agent: Weak<SessionAgent>,
    proc: Arc<OmpProcess>,
    mut watch: Watch,
) -> Polled {
    loop {
        tokio::time::sleep(POLL).await;
        let Some(agent) = agent.upgrade() else {
            return Polled::Done;
        };
        if !agent.runs(&proc).await {
            return Polled::Done;
        }
        if let Some(notice) = watch.drift().await {
            return Polled::Drift(notice);
        }
    }
}

/// The stop notice when the poll ended in a way that leaves the Project unwatched or drifted;
/// a poll that panicked or was cancelled fails closed.
fn verdict(joined: Result<Polled, JoinError>) -> Option<&'static str> {
    match joined {
        Ok(Polled::Done) => None,
        Ok(Polled::Drift(notice)) => Some(notice),
        Err(err) => {
            log::error!("project approval watch ended unexpectedly: {err}");
            Some(CHANGED)
        }
    }
}

#[cfg(test)]
#[path = "project_approval_watch.test.rs"]
mod tests;
