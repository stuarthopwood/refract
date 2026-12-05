// An untrusted launch pins `tools.approval` for the tools the Project's settings files name at
// start, but omp keeps polling those files and applies later edits. The watch runs for one process
// life and ends the Session when the files name a tool the launch did not pin.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use super::{AgentError, SessionAgent};
use crate::omp::process::OmpProcess;
use crate::omp::project_approvals::Watch;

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

    /// Polls until the process is no longer this Session's or the Session is dropped.
    pub(super) fn watch_project_approvals(&self, proc: &Arc<OmpProcess>, watch: Option<Watch>) {
        let Some(mut watch) = watch else { return };
        let agent = Arc::downgrade(&self.arc());
        let proc = proc.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(POLL).await;
                let Some(agent) = agent.upgrade() else { return };
                if !agent.runs(&proc).await {
                    return;
                }
                let Some(notice) = watch.drift().await else {
                    continue;
                };
                // The check awaited, so the process may have ended meanwhile.
                if agent.runs(&proc).await {
                    // Recorded first, so the exit this stop causes finds the status settled.
                    agent.record_start_failure(notice).await;
                    proc.stop().await;
                }
                return;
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
