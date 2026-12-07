// `sessions.openPersonalAgent`: returns the singleton Personal Agent, creating it on first call.
// It needs no Project, repository or branch and creates no Worktree.

use serde_json::Value;

use super::{map_registry_error, now_iso8601, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::store::registry::Session;
use crate::store::session_kind::SessionKind;

pub const PERSONAL_AGENT_NAME: &str = "My Agent";

pub fn register(d: &mut Dispatcher) {
    d.register("sessions.openPersonalAgent", sessions_open_personal_agent);
}

pub fn sessions_open_personal_agent(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        // One lock across the lookup and the insert, so two concurrent opens cannot both create it.
        let mut registry = state.registry.lock().await;
        let existing = registry.personal_session().cloned();
        let session = match existing {
            Some(session) => session,
            None => {
                let now = now_iso8601();
                let session = new_personal_session(now);
                registry
                    .add_session(session.clone())
                    .await
                    .map_err(map_registry_error)?;
                session
            }
        };
        Ok(serde_json::to_value(session).expect("Session is always JSON-serialisable"))
    })
}

fn new_personal_session(now: String) -> Session {
    Session {
        id: uuid::Uuid::new_v4().to_string(),
        kind: SessionKind::Personal,
        repository_id: None,
        name: PERSONAL_AGENT_NAME.to_string(),
        branch: None,
        base_branch: None,
        worktree_path: None,
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: now.clone(),
        last_activity_at: now,
        archived_at: None,
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager: false,
        persona: None,
        paused_held: None,
        current_turn_subagents: None,
        stopped_on_request_conversation: None,
        stopped_on_request_at_size: None,
        pinned_model: false,
        origin_issue: None,
        parent_session_id: None,
    }
}

/// Longest Personal Agent name, in Unicode code points.
pub const PERSONAL_AGENT_NAME_MAX_CHARS: usize = 40;

/// Why a Personal Agent name is refused; `code` is the string the renderer's rule shares.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PersonalAgentNameError {
    Empty,
    TooLong,
    ControlCharacter,
}

impl PersonalAgentNameError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Empty => "empty",
            Self::TooLong => "too_long",
            Self::ControlCharacter => "control_character",
        }
    }

    fn message(self) -> String {
        match self {
            Self::Empty => "The Personal Agent's name can't be empty.".to_string(),
            Self::TooLong => format!(
                "The Personal Agent's name can be at most {PERSONAL_AGENT_NAME_MAX_CHARS} characters."
            ),
            Self::ControlCharacter => {
                "The Personal Agent's name can't contain control characters.".to_string()
            }
        }
    }

    pub fn into_ipc(self) -> IpcError {
        IpcError::new(self.code(), self.message())
    }
}

/// Trims the name and checks it; escaping for prompts and envelopes is each consumer's job.
pub fn validate_personal_agent_name(raw: &str) -> Result<String, PersonalAgentNameError> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(PersonalAgentNameError::Empty);
    }
    if name.chars().count() > PERSONAL_AGENT_NAME_MAX_CHARS {
        return Err(PersonalAgentNameError::TooLong);
    }
    if name
        .chars()
        .any(|c| c.is_control() || is_format_character(c))
    {
        return Err(PersonalAgentNameError::ControlCharacter);
    }
    Ok(name.to_string())
}

/// Unicode category Cf (zero-width and bidi controls can hide or reorder a name); std has no
/// predicate, and a crate for one table is not worth a new dependency.
fn is_format_character(c: char) -> bool {
    const CF: [(u32, u32); 21] = [
        (0x00AD, 0x00AD),
        (0x0600, 0x0605),
        (0x061C, 0x061C),
        (0x06DD, 0x06DD),
        (0x070F, 0x070F),
        (0x0890, 0x0891),
        (0x08E2, 0x08E2),
        (0x180E, 0x180E),
        (0x200B, 0x200F),
        (0x202A, 0x202E),
        (0x2060, 0x2064),
        (0x2066, 0x206F),
        (0xFEFF, 0xFEFF),
        (0xFFF9, 0xFFFB),
        (0x110BD, 0x110BD),
        (0x110CD, 0x110CD),
        (0x13430, 0x1343F),
        (0x1BCA0, 0x1BCA3),
        (0x1D173, 0x1D17A),
        (0xE0001, 0xE0001),
        (0xE0020, 0xE007F),
    ];
    let c = c as u32;
    CF.iter().any(|&(lo, hi)| (lo..=hi).contains(&c))
}

#[cfg(test)]
#[path = "personal_agent.test.rs"]
mod tests;
