// The Personal Agent as Gemini Live's `ask_personal_agent` target: the request goes in as a plain
// typed message and the answer is the assistant text of the turn it starts.
use std::sync::Arc;

use super::clock::BoxFuture;
use super::delegate::{Delegate, DelegateError, OnSent};
use crate::agent_tools::sessions_send::MAX_TEXT_BYTES;
use crate::session::{AgentError, SessionManager};

/// Why a request to the Personal Agent did not produce a reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PaError {
    /// Refused on purpose, for example while the agent is paused.
    Rejected(String),
    /// Could not be sent, or the agent failed.
    Failed(String),
    /// The agent's Session stopped or was removed.
    Gone(String),
}

/// A message that is in the Personal Agent's transcript.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sent {
    /// Turn generation recorded before the send, which `await_reply` needs to tell this turn's
    /// reply from an older one.
    pub generation: u64,
    /// The OMP transcript id of the user message.
    pub item_id: String,
}

/// What the delegate needs from the Personal Agent's Session.
pub trait PaSend: Send + Sync {
    /// Sends `text` as a normal user message and resolves once it is in the transcript.
    fn send(&self, text: String) -> BoxFuture<'_, Result<Sent, PaError>>;
    /// Resolves with the reply text once a turn settles after `since_generation`.
    fn await_reply(&self, since_generation: u64) -> BoxFuture<'_, Result<String, PaError>>;
}

/// `Delegate` over a `PaSend`.
pub struct PersonalAgentDelegate {
    sender: Arc<dyn PaSend>,
    /// The agent runs one turn at a time, so overlapping asks would resolve to the same item or reply.
    turn: tokio::sync::Mutex<()>,
}

impl PersonalAgentDelegate {
    pub fn new(sender: Arc<dyn PaSend>) -> Self {
        Self {
            sender,
            turn: tokio::sync::Mutex::new(()),
        }
    }
}

impl Delegate for PersonalAgentDelegate {
    fn ask(
        &self,
        request: String,
        on_sent: OnSent,
    ) -> BoxFuture<'_, Result<String, DelegateError>> {
        Box::pin(async move {
            if request.len() > MAX_TEXT_BYTES {
                return Err(DelegateError::Rejected(format!(
                    "the request is {} bytes; the limit is {MAX_TEXT_BYTES}",
                    request.len()
                )));
            }
            let _turn = self.turn.lock().await;
            let sent = self.sender.send(request).await.map_err(into_delegate)?;
            on_sent(sent.item_id);
            self.sender
                .await_reply(sent.generation)
                .await
                .map_err(into_delegate)
        })
    }
}

fn into_delegate(err: PaError) -> DelegateError {
    match err {
        PaError::Rejected(why) => DelegateError::Rejected(why),
        PaError::Failed(why) => DelegateError::Failed(why),
        PaError::Gone(why) => DelegateError::Gone(why),
    }
}

/// `PaSend` over the Personal Agent's running Session.
pub struct SessionPaSend {
    manager: Arc<SessionManager>,
    session_id: String,
}

impl SessionPaSend {
    pub fn new(manager: Arc<SessionManager>, session_id: String) -> Self {
        Self {
            manager,
            session_id,
        }
    }

    fn agent(&self) -> Result<Arc<crate::session::SessionAgent>, PaError> {
        self.manager
            .get_agent(&self.session_id)
            .ok_or_else(|| PaError::Gone("The Personal Agent is not running.".to_owned()))
    }
}

impl PaSend for SessionPaSend {
    fn send(&self, text: String) -> BoxFuture<'_, Result<Sent, PaError>> {
        Box::pin(async move {
            let agent = self.agent()?;
            if agent.is_paused().await {
                return Err(PaError::Rejected(
                    "The Personal Agent is paused.".to_owned(),
                ));
            }
            let generation = agent.idle_turn_generation().await.map_err(into_pa)?;
            let previous = agent.last_user_item_id().await;
            agent.send(text, None).await.map_err(into_pa)?;
            let item_id = agent
                .wait_for_user_item_after(previous.as_deref())
                .await
                .map_err(into_pa)?;
            Ok(Sent {
                generation,
                item_id,
            })
        })
    }

    fn await_reply(&self, since_generation: u64) -> BoxFuture<'_, Result<String, PaError>> {
        Box::pin(async move {
            self.agent()?
                .wait_for_reply_after(since_generation)
                .await
                .map_err(into_pa)
        })
    }
}

fn into_pa(err: AgentError) -> PaError {
    if err.is_stopped() {
        PaError::Gone(err.message)
    } else {
        PaError::Failed(err.message)
    }
}

#[cfg(test)]
#[path = "pa_delegate.test.rs"]
mod tests;
