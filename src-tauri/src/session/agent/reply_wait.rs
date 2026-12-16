// Lets a caller outside the Session (the Gemini Live delegate) send one prompt and read the reply.
use std::sync::Arc;
use std::time::Duration;

use super::{AgentError, SessionAgent, SessionStatus};
use crate::omp::transcript::TranscriptItem;

const POLL_MS: u64 = 100;
/// A message OMP accepted shows up in the transcript within moments; longer means it was lost.
const USER_ITEM_TIMEOUT: Duration = Duration::from_secs(10);

/// `AgentError::code` of a Session that stopped or has no process.
const STOPPED_CODE: &str = "reply-stopped";

fn stopped(message: &'static str) -> AgentError {
    AgentError::new(STOPPED_CODE, message)
}

impl AgentError {
    /// True when the Session stopped or has no process (as opposed to being busy or failing).
    pub fn is_stopped(&self) -> bool {
        self.code == STOPPED_CODE
    }
}

impl SessionAgent {
    /// The turn generation to pass to `wait_for_reply_after`. Only an idle, running agent has one,
    /// so a prompt sent right after it cannot be merged into a turn already in flight.
    pub async fn idle_turn_generation(&self) -> Result<u64, AgentError> {
        let state = self.state.lock().await;
        if state.status == SessionStatus::Stopped || state.process.is_none() {
            return Err(stopped("The Session is not running."));
        }
        if state.status == SessionStatus::Idle {
            Ok(state.turn_generation)
        } else {
            Err(AgentError::new("reply-not-idle", "The Session is busy."))
        }
    }

    /// The id of the newest user item in the transcript, to pass to `wait_for_user_item_after`.
    pub async fn last_user_item_id(&self) -> Option<String> {
        let state = self.state.lock().await;
        last_user_id(state.transcript.items()).map(str::to_owned)
    }

    /// Resolves with the id of the user item that appeared after `prev`: the message just sent.
    pub async fn wait_for_user_item_after(&self, prev: Option<&str>) -> Result<String, AgentError> {
        let deadline = tokio::time::Instant::now() + USER_ITEM_TIMEOUT;
        loop {
            {
                let state = self.state.lock().await;
                if state.status == SessionStatus::Stopped || state.process.is_none() {
                    return Err(stopped("The Session stopped before it took the message."));
                }
                let newest = last_user_id(state.transcript.items());
                if let Some(id) = newest.filter(|id| Some(*id) != prev) {
                    return Ok(id.to_owned());
                }
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(AgentError::new(
                    "reply-no-message",
                    "The message never reached the Session's transcript.",
                ));
            }
            tokio::time::sleep(Duration::from_millis(POLL_MS)).await;
        }
    }

    /// Resolves with the assistant text of the first turn settled after `before`.
    pub async fn wait_for_reply_after(&self, before: u64) -> Result<String, AgentError> {
        loop {
            {
                let state = self.state.lock().await;
                if state.status == SessionStatus::Stopped || state.process.is_none() {
                    return Err(stopped("The Session stopped before it replied."));
                }
                if state.status == SessionStatus::Idle
                    && state.turn_generation > before
                    && state.turn_generation % 2 == 0
                {
                    return reply_after_last_user(state.transcript.items()).ok_or_else(|| {
                        AgentError::new("reply-empty", "The Session settled without a reply.")
                    });
                }
            }
            tokio::time::sleep(Duration::from_millis(POLL_MS)).await;
        }
    }
}

fn last_user_id(items: &[Arc<TranscriptItem>]) -> Option<&str> {
    items.iter().rev().find_map(|item| match item.as_ref() {
        TranscriptItem::User { id, .. } => Some(id.as_str()),
        _ => None,
    })
}

/// The last non-empty assistant text after the last user message: the final answer of the turn.
fn reply_after_last_user(items: &[Arc<TranscriptItem>]) -> Option<String> {
    items
        .iter()
        .rev()
        .take_while(|item| !matches!(item.as_ref(), TranscriptItem::User { .. }))
        .find_map(|item| match item.as_ref() {
            TranscriptItem::AssistantText { text, .. } if !text.trim().is_empty() => {
                Some(text.trim().to_owned())
            }
            _ => None,
        })
}

#[cfg(test)]
#[path = "reply_wait.test.rs"]
mod tests;
