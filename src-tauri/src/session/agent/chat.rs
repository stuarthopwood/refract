// Prompt, stop and remove-queued commands for a session agent.

use serde_json::{json, Value};

use super::chat_restore::{empty_restored_queue, parse_restored_queue};
use super::{
    AgentError, SessionAgent, SessionStatus, ABORT_SETTLE_TIMEOUT_MS, DEFAULT_REQUEST_TIMEOUT_MS,
};
use crate::omp::token_guard::shake::SHAKE_PROMPT_WAIT_MS;

/// The longest a scheduled run or Run now waits for an in-flight shake before it sends anyway, so
/// nothing on that send path waits longer than this (SC-001). A user's prompt waits as before.
pub const SCHEDULED_SHAKE_WAIT_MS: u64 = 3_000;

/// How a Session message reached its target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MessageDelivery {
    Sent,
    Queued,
    Held,
}

/// Paused wins over busy; a busy target queues; an idle one takes the message at once.
fn delivery_of(held: bool, response: &Value) -> MessageDelivery {
    if held {
        MessageDelivery::Held
    } else if response.get("queued").and_then(Value::as_bool) == Some(true) {
        MessageDelivery::Queued
    } else {
        MessageDelivery::Sent
    }
}

/// The wire name of a delivery, shared by the agent tool and `checklist.itemMessage`.
pub fn outcome_name(delivery: MessageDelivery) -> &'static str {
    match delivery {
        MessageDelivery::Sent => "sent",
        MessageDelivery::Queued => "queued",
        MessageDelivery::Held => "held",
    }
}

/// Only an idle prompt that is not a drain follow-up gets the working-mode wrapper, and Session
/// messages opt out so the envelope reaches the target verbatim.
fn should_decorate(working: bool, force_follow_up: bool, decorate: bool) -> bool {
    decorate && !working && !force_follow_up
}

impl SessionAgent {
    /// Sends a prompt, or holds it while the session is paused.
    /// OMP expects `message`, not `text`.
    pub async fn send(
        &self,
        text: String,
        images: Option<Vec<Value>>,
    ) -> Result<Value, AgentError> {
        if let Some(held) = self.hold_if_paused(&text, &images).await? {
            return Ok(held);
        }
        self.send_unheld(text, images, false).await
    }

    /// Delivers another Session's envelope: held while paused, steered into the turn in
    /// progress while busy, never decorated, since the envelope text must reach the target verbatim.
    pub async fn send_session_message(&self, text: String) -> Result<MessageDelivery, AgentError> {
        self.deliver_verbatim(text, true, SHAKE_PROMPT_WAIT_MS)
            .await
    }

    /// Delivers a checklist item turn the same way: its text is an envelope the agent must see
    /// byte for byte, and it must not eat the notice meant for the developer's next prompt.
    pub async fn send_checklist_item(&self, text: String) -> Result<MessageDelivery, AgentError> {
        self.start_unstarted_for_checklist_send().await?;
        self.deliver_verbatim(text, false, SHAKE_PROMPT_WAIT_MS)
            .await
    }

    /// Delivers a checklist item turn a scheduled run or Run now sends: it interrupts a busy
    /// target instead of waiting behind its turn. OMP may still report a steer as queued, but it
    /// reaches the running turn rather than after it, so it counts as sent.
    pub async fn send_checklist_item_steered(
        &self,
        text: String,
    ) -> Result<MessageDelivery, AgentError> {
        self.start_unstarted_for_checklist_send().await?;
        Ok(
            match self
                .deliver_verbatim(text, true, SCHEDULED_SHAKE_WAIT_MS)
                .await?
            {
                MessageDelivery::Queued => MessageDelivery::Sent,
                other => other,
            },
        )
    }

    /// `steer` interrupts a busy target; without it a busy target queues the text as a follow-up.
    /// `shake_wait_ms` bounds the wait for an in-flight shake.
    async fn deliver_verbatim(
        &self,
        text: String,
        steer: bool,
        shake_wait_ms: u64,
    ) -> Result<MessageDelivery, AgentError> {
        if self.hold_if_paused(&text, &None).await?.is_some() {
            return Ok(delivery_of(true, &Value::Null));
        }
        let res = self
            .send_unheld_with(text, None, false, false, steer, shake_wait_ms)
            .await?;
        Ok(delivery_of(false, &res))
    }

    /// Sends without the pause gate, so `resume` can drain held messages.
    /// `force_follow_up` avoids racing the status update of the first message in a drain.
    pub(super) async fn send_unheld(
        &self,
        text: String,
        images: Option<Vec<Value>>,
        force_follow_up: bool,
    ) -> Result<Value, AgentError> {
        self.send_unheld_with(
            text,
            images,
            force_follow_up,
            true,
            false,
            SHAKE_PROMPT_WAIT_MS,
        )
        .await
    }

    /// `decorate` adds the working-mode wrapper to an idle send; Session messages pass `false`.
    /// `steer` sends to a busy target as a steer rather than a follow-up.
    pub(super) async fn send_unheld_with(
        &self,
        text: String,
        images: Option<Vec<Value>>,
        force_follow_up: bool,
        decorate: bool,
        steer: bool,
        shake_wait_ms: u64,
    ) -> Result<Value, AgentError> {
        self.wake_after_idle_stop().await?;
        crate::session::token_guard::await_shake(self, shake_wait_ms).await;
        crate::session::working_mode::director_mcp::wait_for_settle(self).await?;
        if decorate {
            self.queue_notice_if_due().await;
        }
        let (proc, working, mut notices, line_due) = {
            let idle_with_process = {
                let state = self.state.lock().await;
                state.status == SessionStatus::Idle && state.process.is_some()
            };
            // A queued role, model or reasoning choice applies before the next prompt.
            if idle_with_process {
                crate::session::pending_selection::drain(self).await;
            }
            let mut state = self.state.lock().await;
            // Marks the user as having acted first, so startup notices stay visible.
            state.transcript.mark_user_acted();
            state.idle_stop.note_send();
            let proc = state.process.clone().ok_or_else(|| {
                AgentError::new(
                    "agent-not-running",
                    format!(
                        "SessionAgent {}: cannot send, no live process",
                        self.session_id
                    ),
                )
            })?;
            let working = matches!(
                state.status,
                SessionStatus::Working | SessionStatus::NeedsYou
            );
            // Only the user's own prompts carry it; a Session envelope reaches its target verbatim.
            let notices = if decorate {
                super::handoff_queue::take_pending_notice(&mut state)
            } else {
                Vec::new()
            };
            (proc, working, notices, decorate && state.checklist_line_due)
        };
        let handoff_count = notices.len();
        let mut consumed_due = false;
        if decorate {
            if let Some(line) = self.checklist_line(line_due).await {
                notices.push(line);
                consumed_due = line_due;
                if line_due {
                    self.state.lock().await.checklist_line_due = false;
                }
            }
        }
        let text = if should_decorate(working, force_follow_up, decorate) {
            crate::session::working_mode::decorate_prompt(self, text).await
        } else {
            text
        };
        let text = super::handoff_queue::with_notice(&notices, &text);
        let mut cmd = json!({ "type": "prompt", "message": text });
        if let Some(images) = images {
            if !images.is_empty() {
                cmd["images"] = Value::Array(images);
            }
        }
        if working && steer {
            cmd["streamingBehavior"] = Value::String("steer".to_string());
        } else if working || force_follow_up {
            cmd["streamingBehavior"] = Value::String("followUp".to_string());
        }
        let sent = proc.request(cmd, DEFAULT_REQUEST_TIMEOUT_MS).await;
        // OMP has the prompt but a chunk failure on another request ate its response: the send
        // is accepted, so nothing is restored and no failure surfaces.
        if let Err(err) = &sent {
            if err.response_lost {
                log::warn!(
                    "SessionAgent {}: prompt response lost to a chunk failure, treating it as sent: {err}",
                    self.session_id
                );
                return Ok(json!({ "queued": working }));
            }
        }
        let accepted =
            matches!(&sent, Ok(res) if res.get("success").and_then(Value::as_bool) == Some(true));
        if !accepted {
            // The agent never saw them: the handoff lines go back ahead of any newer one, and the
            // checklist line is built again from the store next time.
            let mut state = self.state.lock().await;
            notices.truncate(handoff_count);
            state.pending_agent_notice.splice(0..0, notices);
            state.checklist_line_due |= consumed_due;
        }
        let res = sent.map_err(|err| AgentError::new("prompt-failed", err.to_string()))?;
        if !accepted {
            let err_message = res
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("unknown error")
                .to_string();
            let detail = format!("prompt failed: {err_message}");
            self.append_notice(detail.clone(), "error").await;
            return Err(AgentError::new("prompt-failed", detail));
        }
        Ok(json!({ "queued": working }))
    }

    /// Aborts the turn and returns withdrawn queued messages.
    /// Waits for the turn to settle. A no-op while idle or with no live process.
    pub async fn stop(&self) -> Result<Value, AgentError> {
        let (proc, status) = {
            let mut state = self.state.lock().await;
            let proc = state.process.clone();
            let status = state.status;
            // Set only mid-turn, before the abort RPC, so a late tool event cannot race the flag.
            let turn_in_flight = matches!(status, SessionStatus::Working | SessionStatus::NeedsYou)
                && state.turn_generation % 2 == 1;
            if proc.is_some() && turn_in_flight {
                state.turn_abort_requested = true;
            }
            // Stop cancels a handoff deferred to this turn's end, even if the abort RPC then fails. (#1861)
            super::handoff_queue::clear(&mut state);
            (proc, status)
        };
        let Some(proc) = proc else {
            return Ok(empty_restored_queue());
        };
        if status == SessionStatus::Idle {
            return Ok(empty_restored_queue());
        }
        // Older runtimes reject this command, so fall back to a plain `abort`.
        let mut restored = empty_restored_queue();
        // Only `abort_and_restore_queue` withdraws queued turns; a plain `abort` leaves them to run.
        let mut withdrawn = false;
        let abort_result = match proc
            .request(
                json!({ "type": "abort_and_restore_queue" }),
                DEFAULT_REQUEST_TIMEOUT_MS,
            )
            .await
        {
            Ok(res) if res.get("success").and_then(Value::as_bool) == Some(true) => {
                restored = parse_restored_queue(res.get("data").unwrap_or(&Value::Null));
                withdrawn = true;
                Ok(res)
            }
            // Any rejection falls back to plain `abort`, so the turn still stops.
            Ok(_) => {
                proc.request(json!({ "type": "abort" }), DEFAULT_REQUEST_TIMEOUT_MS)
                    .await
            }
            Err(err) => Err(err),
        };
        match abort_result {
            Ok(res) if res.get("success").and_then(Value::as_bool) == Some(true) => {}
            Ok(res) => {
                // The abort did not take effect, so clear the flag.
                self.state.lock().await.turn_abort_requested = false;
                let err_message = res
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown error")
                    .to_string();
                self.append_notice(format!("abort failed: {err_message}"), "error")
                    .await;
            }
            Err(_) => {
                // Timeout or transport error: clear the flag, as above.
                self.state.lock().await.turn_abort_requested = false;
            }
        }
        if withdrawn {
            self.settle_checklist_unstarted().await;
        }
        let mut rx = self.status_tx.subscribe();
        if matches!(*rx.borrow(), SessionStatus::Idle | SessionStatus::Stopped) {
            return Ok(restored);
        }
        let wait = async {
            while rx.changed().await.is_ok() {
                if matches!(*rx.borrow(), SessionStatus::Idle | SessionStatus::Stopped) {
                    return;
                }
            }
        };
        if tokio::time::timeout(
            std::time::Duration::from_millis(ABORT_SETTLE_TIMEOUT_MS),
            wait,
        )
        .await
        .is_err()
        {
            // The queue is already withdrawn, so return it rather than the error.
            let has_restored = restored["messages"]
                .as_array()
                .is_some_and(|messages| !messages.is_empty());
            if has_restored {
                self.append_notice(
                    "Stop is taking longer than expected; your queued messages were returned."
                        .to_string(),
                    "info",
                )
                .await;
                return Ok(restored);
            }
            return Err(AgentError::new(
                "prompt-failed",
                format!(
                    "SessionAgent {}: timed out waiting for idle",
                    self.session_id
                ),
            ));
        }
        Ok(restored)
    }

    /// Shared request for queue commands. Returns the response's `data` on success.
    /// A failed response is posted as a transcript notice and returned as an error.
    pub(super) async fn queue_op(
        &self,
        cmd: Value,
        action: &str,
        no_process_detail: &str,
    ) -> Result<Value, AgentError> {
        let proc = {
            self.state.lock().await.process.clone().ok_or_else(|| {
                AgentError::new(
                    "agent-not-running",
                    format!("SessionAgent {}: {no_process_detail}", self.session_id),
                )
            })?
        };
        let res = proc
            .request(cmd, DEFAULT_REQUEST_TIMEOUT_MS)
            .await
            .map_err(|err| AgentError::new("prompt-failed", err.to_string()))?;
        if res.get("success").and_then(Value::as_bool) != Some(true) {
            let err_message = res
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("unknown error")
                .to_string();
            let detail = format!("{action} failed: {err_message}");
            self.append_notice(detail.clone(), "error").await;
            return Err(AgentError::new("prompt-failed", detail));
        }
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    /// Removes a queued message. OMP only matches within the queue named by `queue`.
    pub async fn remove_queued(&self, text: String, queue: &str) -> Result<Value, AgentError> {
        if self.remove_held(&text).await {
            self.settle_removed_turn(&text).await;
            return Ok(json!({ "removed": true }));
        }
        let data = self
            .queue_op(
                json!({ "type": "remove_queued_message", "message": text, "queue": queue }),
                "remove_queued_message",
                "cannot remove a queued message, no live process",
            )
            .await?;
        let removed = data
            .get("removed")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if removed {
            self.settle_removed_turn(&text).await;
        }
        Ok(json!({ "removed": removed }))
    }

    /// Promotes a queued follow-up to steering in one atomic call, so it cannot be lost.
    /// `promoted: false` means it was already delivered.
    pub async fn send_now(&self, text: String) -> Result<Value, AgentError> {
        let data = self
            .queue_op(
                json!({ "type": "promote_queued_message", "message": text }),
                "promote_queued_message",
                "cannot send now, no live process",
            )
            .await?;
        let promoted = data
            .get("promoted")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        Ok(json!({ "promoted": promoted }))
    }
}

#[cfg(test)]
#[path = "chat.test.rs"]
mod tests;

#[cfg(test)]
#[path = "chat_scheduled.test.rs"]
mod scheduled_scenarios;
