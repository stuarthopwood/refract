use std::sync::Arc;

use super::{AgentError, SessionAgent, SessionStatus};
use crate::omp::process::OmpProcess;

impl SessionAgent {
    /// Fails the attempt when a concurrent exit cleared `state.process` mid-launch. A
    /// requested stop ends stopped, not start-failed.
    pub(super) async fn fail_if_process_changed(
        &self,
        proc: &Arc<OmpProcess>,
        failure_prefix: &str,
    ) -> Result<(), AgentError> {
        if self.state.lock().await.process.as_ref().map(Arc::as_ptr) == Some(Arc::as_ptr(proc)) {
            return Ok(());
        }
        if self.state.lock().await.stop_requested {
            self.mark_stopped_not_started().await;
            return Err(AgentError::new(
                "not-started",
                "SessionAgent: stop requested during launch",
            ));
        }
        Err(self
            .fail_start("start-failed", failure_prefix, "agent exited during start")
            .await)
    }

    /// Records a failed start under `failure_prefix` and returns the error that ends the attempt.
    pub(super) async fn fail_start(
        &self,
        code: &'static str,
        failure_prefix: &str,
        message: &str,
    ) -> AgentError {
        let detail = format!("{failure_prefix}{message}");
        self.record_start_failure(&detail).await;
        AgentError::new(code, detail)
    }

    /// Adds an error notice and sets `start-failed`, so a failed start never leaves a blank chat.
    /// `pub(in crate::session)`: also called from `session::start_queue`.
    pub(in crate::session) async fn record_start_failure(&self, detail: &str) {
        self.append_notice(detail.to_string(), "error").await;
        self.set_status(
            SessionStatus::Stopped,
            Some("start-failed"),
            Some(detail.to_string()),
        )
        .await;
    }
}
