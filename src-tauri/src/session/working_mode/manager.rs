// A Manager Session (#2673): a Director's child that owns one goal. Its hidden instruction rides on its
// first turn only, and it cannot become a Director itself. The limits are the tool profile and the
// registry row; the instruction only steers.

use crate::omp::transcript::file_attachment_markers::HIDDEN_INSTRUCTION_OPEN;
use crate::session::agent::{AgentError, SessionAgent};

const INSTRUCTION: &str = "You are a Manager: you own this one goal. Delegate every change to Staff with the task tool. Report to the Director that started you with refract_send_session_message when the goal is done or you are blocked. Never address the developer, and never create Sessions.";

/// Read from the registry row, so a Manager stays one across restarts.
pub(super) async fn is_manager(agent: &SessionAgent) -> bool {
    agent
        .registry()
        .lock()
        .await
        .get_session(agent.session_id())
        .is_some_and(|row| row.manager)
}

pub(super) fn refuse_director() -> AgentError {
    AgentError::new(
        "invalid-argument",
        "A Manager cannot enter Director mode: it delegates to its own Staff and reports to its Director.",
    )
}

/// The Manager's first turn: the parent envelope with the hidden instruction after it, which the
/// transcript cuts off. Any other Session's turn comes back unchanged.
pub(crate) async fn decorate_first_turn(agent: &SessionAgent, turn: String) -> String {
    if !is_manager(agent).await {
        return turn;
    }
    format!("{turn}{HIDDEN_INSTRUCTION_OPEN}{INSTRUCTION}")
}

#[cfg(test)]
#[path = "manager.test.rs"]
mod tests;
