// `refract_handoff` (#2670): who may call it, and the native entry the router dispatches to.

use std::sync::Arc;

use serde_json::{json, Value};

use super::handoff_tool_schema::check_args;
use super::router::ToolError;
use crate::omp::token_guard::counter::AUTO_HANDOFF_CALLS;
use crate::session::agent::SessionAgent;
use crate::session::auto_handoff::State;

/// Why the call cannot proceed, or `None` when it may.
pub fn refusal(state: &State, calls: u32, setting_on: bool) -> Option<String> {
    if !setting_on {
        return Some("Automatic handoff is off in Settings.".to_string());
    }
    if state.in_progress {
        return Some("A handoff is already in progress.".to_string());
    }
    if state.done {
        return Some("This Conversation already handed off.".to_string());
    }
    if state.failed {
        return Some(
            "An automatic handoff failed in this Conversation; the developer can use Hand off now."
                .to_string(),
        );
    }
    if calls < AUTO_HANDOFF_CALLS {
        return Some(format!(
            "Not available until the Conversation reaches {AUTO_HANDOFF_CALLS} model calls (now {calls})."
        ));
    }
    None
}

/// Validates the summary; the handoff itself is not wired to the agent yet, so the call answers
/// with a refusal and changes nothing.
pub async fn handoff(_agent: &Arc<SessionAgent>, args: &Value) -> Result<Value, ToolError> {
    check_args(args)?;
    Ok(json!({ "ok": false, "reason": "Automatic handoff is not available in this build yet." }))
}

#[cfg(test)]
#[path = "handoff_tool.test.rs"]
mod tests;
