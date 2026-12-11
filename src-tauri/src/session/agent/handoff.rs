// Hand off (#1212): asks the agent for a summary, then starts a fresh Conversation with it.

use std::time::Duration;

use super::start_with_message::{FirstMessage, StartStage, StartThenSendError};
use super::{AgentError, SessionAgent, SessionStatus};

const SUMMARY_PROMPT: &str = "Write a handoff summary so a fresh conversation can continue this work: the goal, what is done, decisions made, files touched, open problems, and the exact next step. Reply with the summary only; do not call any tools.";
const SUMMARY_TIMEOUT_SECS: u64 = 180;
const POLL_MS: u64 = 100;
const MAX_SUMMARY_CHARS: usize = 12_000;

/// Caps the summary at a char boundary.
fn truncate_summary(summary: &str) -> String {
    match summary.char_indices().nth(MAX_SUMMARY_CHARS) {
        Some((end, _)) => format!("{}\n\n[summary truncated]", &summary[..end]),
        None => summary.to_string(),
    }
}

/// Maps a failed start-and-send to the handoff error; after the new Conversation exists the old one is gone.
pub(super) fn handoff_start_error(failed: StartThenSendError) -> AgentError {
    match failed.stage {
        StartStage::BeforeNew => failed.error,
        StartStage::AfterNew => AgentError::new(
            "handoff-send-failed",
            format!(
                "The new Conversation was started but the summary could not be sent: {}",
                failed.error.message
            ),
        ),
    }
}

fn is_idle_with_process(state: &super::AgentState) -> bool {
    state.status == SessionStatus::Idle && state.process.is_some()
}

fn not_idle() -> AgentError {
    AgentError::new(
        "not-idle",
        "Hand off needs the Session to be idle.".to_string(),
    )
}

impl SessionAgent {
    /// Only while idle with a live process. A failure before the new Conversation exists leaves the old one intact.
    /// Claims the Conversation's one handoff, so an automatic run or the agent's tool cannot start beside it.
    pub async fn hand_off(&self) -> Result<(), AgentError> {
        // Refused before claiming, so a click that cannot run leaves the Conversation's guard alone.
        let idle = {
            let state = self.state.lock().await;
            is_idle_with_process(&state)
        };
        if !idle {
            return Err(not_idle());
        }
        if !self.auto_handoff().lock().unwrap().begin_manual() {
            return Err(AgentError::new(
                "handoff-in-progress",
                "A handoff is already in progress.".to_string(),
            ));
        }
        let result = self.hand_off_claimed().await;
        match &result {
            Ok(()) => {
                self.auto_handoff().lock().unwrap().finish_ok();
                // The new Conversation starts with a clean handoff state.
                self.reset_auto_handoff().await;
            }
            // A manual failure keeps automatic handoff on; only an automatic failure stands it down.
            Err(_) => self.auto_handoff().lock().unwrap().finish_manual_failed(),
        }
        result
    }

    async fn hand_off_claimed(&self) -> Result<(), AgentError> {
        let summary = self.write_handoff_summary().await?;
        self.start_conversation_then_send(FirstMessage {
            text: format!("Continuing from a previous conversation. Handoff summary:\n\n{summary}"),
            handoff_note: false,
        })
        .await
        .map_err(handoff_start_error)?;
        Ok(())
    }

    /// Asks the idle agent for the handoff summary and waits for it; shared by the manual and the
    /// automatic handoff. Nothing is stopped or started here.
    pub(super) async fn write_handoff_summary(&self) -> Result<String, AgentError> {
        let before = {
            let state = self.state.lock().await;
            if !is_idle_with_process(&state) {
                return Err(not_idle());
            }
            state.turn_generation
        };
        crate::session::token_guard::begin_summary_capture(self).await;
        let sent = self.send(SUMMARY_PROMPT.to_string(), None).await;
        let settled = match sent {
            Ok(_) => self.wait_for_settle_after(before).await,
            Err(err) => Err(err),
        };
        let summary = crate::session::token_guard::end_summary_capture(self, settled.is_ok()).await;
        settled?;
        if summary.as_deref().is_none_or(|s| s.trim().is_empty()) {
            crate::session::token_guard::clear_summary_suppression(self).await;
        }
        let summary = summary.filter(|s| !s.trim().is_empty()).ok_or_else(|| {
            AgentError::new(
                "handoff-empty",
                "The agent returned no summary, so nothing was handed off.".to_string(),
            )
        })?;
        Ok(truncate_summary(&summary))
    }

    /// Polls for a later, settled turn generation while the Session is idle.
    async fn wait_for_settle_after(&self, before: u64) -> Result<(), AgentError> {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(SUMMARY_TIMEOUT_SECS);
        loop {
            {
                let state = self.state.lock().await;
                if state.status == SessionStatus::Stopped || state.process.is_none() {
                    return Err(AgentError::new(
                        "handoff-stopped",
                        "The Session stopped before the summary finished.".to_string(),
                    ));
                }
                if state.status == SessionStatus::Idle
                    && state.turn_generation > before
                    && state.turn_generation % 2 == 0
                {
                    return Ok(());
                }
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(AgentError::new(
                    "handoff-timeout",
                    "The summary took too long; nothing was handed off.".to_string(),
                ));
            }
            tokio::time::sleep(Duration::from_millis(POLL_MS)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_summary_is_cut_on_a_char_boundary() {
        let long = "é".repeat(MAX_SUMMARY_CHARS + 5);
        let cut = truncate_summary(&long);
        assert!(cut.ends_with("[summary truncated]"));
        assert_eq!(cut.matches('é').count(), MAX_SUMMARY_CHARS);
        assert_eq!(truncate_summary("short"), "short");
    }
}
