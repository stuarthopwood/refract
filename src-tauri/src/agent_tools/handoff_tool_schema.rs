// `refract_handoff`: the tool's name, description, parameter schema and input check. The Session is
// never an argument; the call always acts on the caller's own Session.

use serde_json::{json, Value};

use super::router::{ToolError, INVALID_INPUT};
use crate::session::subagents_synthesis::is_format_char;

pub const REFRACT_HANDOFF: &str = "refract_handoff";

/// Longest summary, in characters.
pub const MAX_SUMMARY: usize = 12_000;

pub fn description() -> &'static str {
    "Hand this Conversation off to a fresh one when Refract's long-conversation notice tells you \
to. Pass `summary`: the goal, what is done, the current state and the next steps, written so the \
new Conversation can continue without the history. Refract ends this Conversation after your \
turn and starts the new one with your summary. It is refused before the notice, when automatic \
handoff is off, or when a handoff already ran."
}

pub fn parameters() -> Value {
    json!({
        "type": "object",
        "properties": {
            "summary": {
                "type": "string",
                "minLength": 1,
                "maxLength": MAX_SUMMARY,
                "description": "The handoff summary: goal, progress, state and next steps."
            }
        },
        "required": ["summary"],
        "additionalProperties": false
    })
}

fn invalid(message: impl Into<String>) -> ToolError {
    ToolError::new(INVALID_INPUT, message)
}

/// The summary with control and invisible format characters other than newline and tab removed.
pub fn check_args(args: &Value) -> Result<String, ToolError> {
    let object = args
        .as_object()
        .ok_or_else(|| invalid("arguments must be an object"))?;
    if let Some(key) = object.keys().find(|k| *k != "summary") {
        return Err(invalid(format!(
            "arguments.{key} is not allowed; allowed keys: summary"
        )));
    }
    let raw = object
        .get("summary")
        .ok_or_else(|| invalid("arguments.summary is required"))?
        .as_str()
        .ok_or_else(|| invalid("arguments.summary must be a string"))?;
    let summary: String = raw
        .chars()
        .filter(|c| (!c.is_control() && !is_format_char(*c)) || matches!(c, '\n' | '\t'))
        .collect();
    if summary.trim().is_empty() {
        return Err(invalid("arguments.summary must not be empty"));
    }
    if summary.chars().count() > MAX_SUMMARY {
        return Err(invalid(format!(
            "arguments.summary must be at most {MAX_SUMMARY} characters"
        )));
    }
    Ok(summary)
}
