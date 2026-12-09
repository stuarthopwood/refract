// `refract_handoff` (#2670): who may call it, and the native entry the router dispatches to.

use std::sync::Arc;

use serde_json::{json, Value};

use super::handoff_tool_schema::check_args;
use super::router::ToolError;
use crate::session::agent::SessionAgent;
use crate::session::auto_handoff::{effective_threshold, State};

/// Why the call cannot proceed, or `None` when it may.
pub fn refusal(state: &State, calls: u32, setting_on: bool) -> Option<String> {
    refusal_at(state, calls, setting_on, effective_threshold())
}

/// `refusal` with the threshold passed in, so tests never read the debug-only override.
fn refusal_at(state: &State, calls: u32, setting_on: bool, threshold: u32) -> Option<String> {
    if !setting_on || state.off_at_start {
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
    if calls < threshold {
        return Some(format!(
            "Not available until the Conversation reaches {threshold} model calls (now {calls})."
        ));
    }
    None
}

/// Flags the handoff to start when this turn ends, with the agent's own summary; never blocks
/// the turn.
pub async fn handoff(agent: &Arc<SessionAgent>, args: &Value) -> Result<Value, ToolError> {
    let summary = check_args(args)?;
    Ok(
        match agent.request_handoff_by_tool(summary, refusal).await {
            Ok(()) => json!({ "ok": true, "message": "Handoff will start when this turn ends." }),
            Err(reason) => json!({ "ok": false, "reason": reason }),
        },
    )
}

#[cfg(test)]
#[path = "handoff_tool.test.rs"]
mod tests;

#[cfg(test)]
#[path = "handoff_tool_gate.test.rs"]
mod gate_tests;
