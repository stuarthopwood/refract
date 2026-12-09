// Automatic handoff wiring (#2670): the settled-turn decision, the one-time notice, the per-Conversation
// reset and the `refract_handoff` request. The decision itself is pure and lives in `session::auto_handoff`.

use std::sync::Arc;

use super::auto_handoff_steps::AgentHandoffSteps;
use super::SessionAgent;
use crate::session::auto_handoff::{at_settle, next_step, notice_text, Settle, State, Step};
use crate::session::auto_handoff_run::{event_payload, run, Outcome, Phase};
use crate::session::token_guard::{current_calls, current_conversation_id};

impl SessionAgent {
    /// A new or switched Conversation starts clean, with the setting as it is now. A handoff that is
    /// running keeps its bookkeeping: its own launch reaches here, and `run_handoff` resets afterwards.
    pub(in crate::session) async fn reset_auto_handoff(&self) {
        let setting_on = self.settings.lock().await.get().auto_handoff;
        let mut state = self.auto_handoff.lock().unwrap();
        if !state.in_progress {
            *state = State::for_conversation(setting_on);
        }
    }

    /// `refract_handoff`: refuses with a reason, or flags the handoff to start when this turn ends.
    /// Checking and flagging share one lock, so two calls cannot both be accepted against stale state.
    pub async fn request_handoff_by_tool(
        &self,
        summary: String,
        refuse: impl FnOnce(&State, u32, bool) -> Option<String>,
    ) -> Result<(), String> {
        let setting_on = self.settings.lock().await.get().auto_handoff;
        let calls = current_calls(self).await;
        let mut state = self.auto_handoff.lock().unwrap();
        if let Some(reason) = refuse(&state, calls, setting_on) {
            return Err(reason);
        }
        state.tool_requested = true;
        state.handed_summary = Some(summary);
        Ok(())
    }

    /// Queues the long-Conversation notice once, from the send path, so a Session that is idle and
    /// already past the threshold still hears it. The settle path shares the same one-time claim.
    pub(super) async fn queue_notice_if_due(&self) {
        let setting_on = self.settings.lock().await.get().auto_handoff;
        let calls = current_calls(self).await;
        let due = {
            let mut state = self.auto_handoff.lock().unwrap();
            let due = next_step(&state, calls, setting_on) == Step::Notify;
            if due {
                state.notified_at_calls = Some(calls);
            }
            due
        };
        if due {
            self.post_notice(calls).await;
        }
    }

    async fn post_notice(&self, calls: u32) {
        self.state
            .lock()
            .await
            .pending_agent_notice
            .push(notice_text(calls));
        let conversation = current_conversation_id(self).await;
        self.events().emit_token_guard_auto_handoff(event_payload(
            self.session_id(),
            &conversation,
            Phase::Notified,
            false,
            None,
        ));
    }

    /// Runs on every genuine settle. `true` means a handoff owns this settle, so the post-turn shake
    /// must not also run against a Conversation that is about to be replaced.
    pub(super) async fn on_auto_handoff_settle(&self) -> bool {
        let setting_on = self.settings.lock().await.get().auto_handoff;
        let calls = current_calls(self).await;
        let mid_turn = {
            let state = self.state.lock().await;
            !state.queue_follow_up.is_empty() || !state.queue_steering.is_empty()
        };
        let decision = {
            let mut state = self.auto_handoff.lock().unwrap();
            let decision = at_settle(&state, calls, setting_on, mid_turn);
            match decision {
                Settle::Notify => state.notified_at_calls = Some(calls),
                Settle::Run { .. } => state.tool_requested = false,
                Settle::Nothing if !setting_on => {
                    state.tool_requested = false;
                    state.handed_summary = None;
                }
                Settle::Nothing => {}
            }
            decision
        };
        match decision {
            Settle::Nothing => false,
            Settle::Notify => {
                self.post_notice(calls).await;
                false
            }
            Settle::Run { forced } => {
                // Spawned: the run sends prompts whose replies the frame loop must keep reading.
                let agent = self.arc();
                tokio::spawn(async move { run_handoff(agent, forced).await });
                true
            }
        }
    }
}

async fn run_handoff(agent: Arc<SessionAgent>, forced: bool) {
    let conversation = current_conversation_id(&agent).await;
    let steps = AgentHandoffSteps::new(agent.clone(), conversation);
    let outcome = run(agent.auto_handoff(), &steps, forced).await;
    reset_if_new_conversation(&agent, &outcome).await;
}

/// `run` marked the old Conversation done or failed; when the new one is live it starts clean.
async fn reset_if_new_conversation(agent: &SessionAgent, outcome: &Outcome) {
    if matches!(outcome, Outcome::Done | Outcome::FailedInNewConversation(_)) {
        agent.reset_auto_handoff().await;
    }
}

#[cfg(test)]
#[path = "auto_handoff_settle.test.rs"]
mod tests;

#[cfg(test)]
#[path = "auto_handoff_gap.test.rs"]
mod gap_tests;

#[cfg(test)]
#[path = "auto_handoff_recovery.test.rs"]
mod recovery_tests;
