// The agent-side steps of an automatic handoff (#2670): cancel this Session's subagents without
// pausing it, stop only this Session's own process, then launch the new Conversation.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::handoff::handoff_start_error;
use super::start_with_message::FirstMessage;
use super::{AgentError, SessionAgent, SessionStatus};
use crate::session::auto_handoff::State;
use crate::session::auto_handoff_run::{event_payload, HandoffSteps, Phase};

const STOP_POLL_MS: u64 = 100;
const STOP_POLL_STEPS: u64 = 100;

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
            "The agent process did not stop in time; the new Conversation was not started."
                .to_string(),
        ))
    }
}

/// Drives one handoff for a Session; `conversation_id` names the Conversation being handed off.
pub struct AgentHandoffSteps {
    agent: Arc<SessionAgent>,
    conversation_id: String,
}

impl AgentHandoffSteps {
    pub fn new(agent: Arc<SessionAgent>, conversation_id: String) -> Self {
        Self {
            agent,
            conversation_id,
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

    async fn stop_own_process(&self) {
        if let Err(err) = self.agent.stop_own_process_for_handoff().await {
            log::warn!("handoff: {err}");
        }
    }

    async fn launch_new(&self, first_turn: String) -> Result<(), AgentError> {
        self.agent
            .start_conversation_then_send(FirstMessage {
                text: first_turn,
                handoff_note: false,
            })
            .await
            .map_err(handoff_start_error)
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
