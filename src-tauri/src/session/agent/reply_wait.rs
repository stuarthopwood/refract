// Lets a caller outside the Session (the Gemini Live delegate) send one prompt and read the reply.
use std::sync::Arc;
use std::time::Duration;

use super::{AgentError, SessionAgent, SessionStatus};
use crate::omp::transcript::TranscriptItem;

const POLL_MS: u64 = 100;

impl SessionAgent {
    /// The turn generation to pass to `wait_for_reply_after`. Only an idle, running agent has one,
    /// so a prompt sent right after it cannot be merged into a turn already in flight.
    pub async fn idle_turn_generation(&self) -> Result<u64, AgentError> {
        let state = self.state.lock().await;
        if state.status == SessionStatus::Idle && state.process.is_some() {
            Ok(state.turn_generation)
        } else {
            Err(AgentError::new(
                "reply-not-idle",
                "The Session is busy or not running.",
            ))
        }
    }

    /// Resolves with the assistant text of the first turn settled after `before`.
    pub async fn wait_for_reply_after(&self, before: u64) -> Result<String, AgentError> {
        loop {
            {
                let state = self.state.lock().await;
                if state.status == SessionStatus::Stopped || state.process.is_none() {
                    return Err(AgentError::new(
                        "reply-stopped",
                        "The Session stopped before it replied.",
                    ));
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
mod tests {
    use super::*;

    fn assistant(id: &str, text: &str) -> Arc<TranscriptItem> {
        Arc::new(TranscriptItem::AssistantText {
            id: id.into(),
            text: text.into(),
            streaming: false,
        })
    }

    #[test]
    fn the_last_non_empty_assistant_text_is_the_reply() {
        let items = [
            assistant("a", "first"),
            assistant("b", "  done "),
            assistant("c", " "),
        ];
        assert_eq!(reply_after_last_user(&items).as_deref(), Some("done"));
    }

    #[test]
    fn no_assistant_text_is_no_reply() {
        assert_eq!(reply_after_last_user(&[]), None);
        assert_eq!(reply_after_last_user(&[assistant("a", "")]), None);
    }
}
