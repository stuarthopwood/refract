// The agent-side steps of an automatic handoff (#2670): cancel this Session's subagents without
// pausing it, stop only this Session's own process, then launch the new Conversation.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::handoff::handoff_start_error;
use super::handoff_queue::notice_with;
use super::start_with_message::FirstMessage;
use super::{AgentError, SessionAgent, SessionStatus};
use crate::session::auto_handoff::State;
use crate::session::auto_handoff_run::{event_payload, HandoffSteps, Phase, Resumed};

const STOP_POLL_MS: u64 = 100;
// A shorter wait under test, so the never-stops case does not take ten seconds.
#[cfg(not(test))]
const STOP_POLL_STEPS: u64 = 100;
#[cfg(test)]
const STOP_POLL_STEPS: u64 = 20;

impl SessionAgent {
    /// This Conversation's handoff bookkeeping, for the turn-settled flow and `refract_handoff`.
    pub(in crate::session) fn auto_handoff(&self) -> &Mutex<State> {
        &self.auto_handoff
    }

    /// Unlike Pause, sets no gate and posts no notices: the new Conversation's first turn must not be held.
    pub(in crate::session) async fn cancel_subagents_for_handoff(&self) {
        let ids = match self.running_subagent_ids().await {
            Ok(ids) => ids,
            Err(reason) => {
                log::warn!("handoff: could not list subagents: {reason}");
                return;
            }
        };
        self.cancel_ids(ids, "handoff").await;
    }

    /// The user-stop path, so subagents settle as stopped and the exit is never read as a crash. Returns
    /// once the process is gone and `Stopped` is recorded, because a launch before that is a no-op.
    pub(in crate::session) async fn stop_own_process_for_handoff(&self) -> Result<(), AgentError> {
        self.shutdown().await;
        for _ in 0..STOP_POLL_STEPS {
            if !self.has_process().await && self.status().await == SessionStatus::Stopped {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(STOP_POLL_MS)).await;
        }
        Err(AgentError::new(
            "handoff-stop-timeout",
            "The agent process did not stop in time; the new Conversation was not started. \
             If it never stops, restart the Session."
                .to_string(),
        ))
    }
}

/// Drives one handoff for a Session; `conversation_id` names the Conversation being handed off.
pub struct AgentHandoffSteps {
    agent: Arc<SessionAgent>,
    conversation_id: String,
    /// The Conversation file at the stop, so a failed launch can bring the same Conversation back.
    old_conversation: Mutex<Option<String>>,
}

impl AgentHandoffSteps {
    pub fn new(agent: Arc<SessionAgent>, conversation_id: String) -> Self {
        Self {
            agent,
            conversation_id,
            old_conversation: Mutex::new(None),
        }
    }
}

impl HandoffSteps for AgentHandoffSteps {
    async fn write_summary(&self, forced: bool) -> Result<String, AgentError> {
        let handed = if forced {
            None
        } else {
            self.agent
                .auto_handoff()
                .lock()
                .unwrap()
                .handed_summary
                .take()
        };
        match handed {
            Some(summary) => Ok(summary),
            None => self.agent.write_handoff_summary().await,
        }
    }

    async fn cancel_subagents(&self) {
        self.agent.cancel_subagents_for_handoff().await;
    }

    async fn stop_own_process(&self) -> Result<(), AgentError> {
        let path = self.agent.current_conversation_path().await;
        *self.old_conversation.lock().unwrap() = path;
        self.agent.stop_own_process_for_handoff().await
    }

    async fn launch_new(&self, first_turn: String) -> Result<(), AgentError> {
        if crate::session::auto_handoff::take_launch_failure() {
            return Err(AgentError::new(
                "handoff-launch-failed",
                "The new Conversation could not be launched.".to_string(),
            ));
        }
        self.agent
            .start_conversation_then_send(FirstMessage {
                text: first_turn,
                handoff_note: false,
            })
            .await
            .map_err(handoff_start_error)
    }

    async fn resume_old(&self) -> Result<Resumed, AgentError> {
        // A launch that got as far as the new Conversation left a live process: nothing to bring back.
        if self.agent.has_process().await {
            return Ok(Resumed::New);
        }
        let path = self.old_conversation.lock().unwrap().clone();
        // Without a file, starting would open a different, empty Conversation, not the old one.
        let Some(path) = path else {
            return Err(AgentError::new(
                "handoff-resume-unavailable",
                "The previous Conversation has no saved file to resume; restart the Session."
                    .to_string(),
            ));
        };
        self.agent.start_with_conversation(Some(path)).await?;
        Ok(Resumed::Old)
    }

    async fn notify_failed(&self, reason: String) {
        self.agent
            .state
            .lock()
            .await
            .pending_agent_notice
            .push(notice_with("Handoff failed", &reason));
    }

    fn emit(&self, phase: Phase, forced: bool, reason: Option<String>) {
        self.agent
            .events()
            .emit_token_guard_auto_handoff(event_payload(
                self.agent.session_id(),
                &self.conversation_id,
                phase,
                forced,
                reason.as_deref(),
            ));
    }
}

#[cfg(test)]
#[path = "auto_handoff_steps.test.rs"]
mod tests;

#[cfg(test)]
#[path = "auto_handoff_carry.test.rs"]
mod carry_tests;
