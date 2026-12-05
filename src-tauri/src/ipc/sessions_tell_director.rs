// IPC handler for `sessions.tellDirector` (#2673): the developer's note from a Manager's composer to
// the Director above it. Main reads the Director from the Manager's row, never from the renderer, and
// never starts a stopped Director: a note nobody can read would only sit in a dead Session.

use std::future::Future;

use serde_json::{json, Value};

use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::agent_tools::envelope::wrap_user;
use crate::agent_tools::sessions::status_of;
use crate::agent_tools::sessions_send::MAX_TEXT_BYTES;
use crate::session::agent::{outcome_name, MessageDelivery};
use crate::session::AgentError;

pub fn register(d: &mut Dispatcher) {
    d.register("sessions.tellDirector", sessions_tell_director);
}

/// What the handler needs from the running app; tests stand in for it.
pub trait TellHost {
    fn summaries(&self) -> impl Future<Output = Vec<Value>> + Send;
    /// The developer's name for the Project, or `None` when the Project no longer exists.
    fn user_name(&self, repository_id: &str) -> impl Future<Output = Option<String>> + Send;
    /// A steer while the Director works, else a new turn (`send_session_message`).
    fn deliver(
        &self,
        id: &str,
        text: String,
    ) -> impl Future<Output = Result<MessageDelivery, AgentError>> + Send;
}

struct AppHost<'a> {
    state: &'a AppState,
}

impl TellHost for AppHost<'_> {
    async fn summaries(&self) -> Vec<Value> {
        self.state.session_manager.summaries().await
    }

    async fn user_name(&self, repository_id: &str) -> Option<String> {
        let repository = self
            .state
            .registry
            .lock()
            .await
            .get_repository(repository_id)
            .cloned()?;
        Some(
            super::repositories::resolve_user_name(
                &repository.id,
                std::path::Path::new(&repository.path),
            )
            .await,
        )
    }

    async fn deliver(&self, id: &str, text: String) -> Result<MessageDelivery, AgentError> {
        match self.state.session_manager.get_agent(id) {
            Some(agent) => agent.send_session_message(text).await,
            None => Err(AgentError::new(
                "agent-not-running",
                "the Director has no live agent",
            )),
        }
    }
}

fn not_running(shown: &str) -> IpcError {
    IpcError::new(
        "session_not_running",
        format!("the Director is {shown}; Tell the Director never starts a Session"),
    )
}

pub async fn tell_director_with(
    host: &impl TellHost,
    session_id: &str,
    text: &str,
) -> Result<Value, IpcError> {
    if text.trim().is_empty() {
        return Err(invalid_argument("text must not be empty"));
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err(invalid_argument(format!(
            "text is {} bytes; the limit is {MAX_TEXT_BYTES}",
            text.len()
        )));
    }
    let summaries = host.summaries().await;
    let find = |id: &str| summaries.iter().find(|s| s["id"].as_str() == Some(id));
    let manager = find(session_id)
        .ok_or_else(|| IpcError::new("not-found", format!("no Session has id {session_id}")))?;
    if manager["manager"].as_bool() != Some(true) {
        return Err(IpcError::new(
            "not-a-manager",
            "Tell the Director is only for a Manager Session",
        ));
    }
    let director = manager["parentSessionId"]
        .as_str()
        .and_then(find)
        .ok_or_else(|| not_running("gone"))?;
    // A stopped Director that kept its pause reads as `paused` but has no process to deliver to.
    let stopped =
        status_of(director).0 == "stopped" || director["status"].as_str() == Some("stopped");
    if director["archivedAt"].is_string() {
        return Err(not_running("archived"));
    }
    if stopped {
        return Err(not_running("stopped"));
    }
    let director_id = director["id"].as_str().unwrap_or_default();
    let repository_id = manager["repositoryId"].as_str().unwrap_or_default();
    let developer = host
        .user_name(repository_id)
        .await
        .ok_or_else(|| IpcError::new("not-found", "the Manager's Project no longer exists"))?;
    let manager_name = manager["name"].as_str().unwrap_or(session_id);
    let envelope = wrap_user(&developer, manager_name, session_id, text);
    match host.deliver(director_id, envelope).await {
        Ok(delivery) => Ok(json!({ "outcome": outcome_name(delivery) })),
        Err(err) if err.code == "agent-not-running" => {
            Err(not_running("stopped before the note was sent"))
        }
        Err(err) => Err(IpcError::new(err.code, err.message)),
    }
}

pub fn sessions_tell_director(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(session_id), Some(text)) = (arg_str(&args, 0), arg_str(&args, 1)) else {
            return Err(invalid_argument(
                "sessions.tellDirector expects a Session id and a text",
            ));
        };
        tell_director_with(&AppHost { state: &state }, session_id, text).await
    })
}

#[cfg(test)]
#[path = "sessions_tell_director.test.rs"]
mod tests;
