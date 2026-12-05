// `refract_staff_names`: the tool's name, description, parameter schema and input check. The
// Project and the tone are never arguments; the handler takes them from the caller's Session and
// the settings.

use serde_json::{json, Value};

use super::router::{ToolError, INVALID_INPUT};
use crate::personas::registry::Spec;

pub const STAFF_NAMES: &str = "refract_staff_names";

/// Most names one call reserves.
pub const MAX_COUNT: usize = 8;

/// Longest `for[].agent` or `for[].task`: the title only needs a few words, and the value is
/// model-supplied text that ends up in the registry.
pub const MAX_TEXT: usize = 200;

pub fn description() -> &'static str {
    "Reserve display names for the subagents you are about to spawn. ALWAYS call this once, before \
you call `task` to spawn subagents, with `count` the number of `task` entries (1 to 8). Then give \
each `task` entry one returned `taskName` as its name, unchanged; do not invent names. Refract \
shows the person's `displayName` and `title` for that agent. Pass `for` to say what each is for, \
one `{ agent, task }` per name in order (`agent` the agent type, `task` a few words), so the \
title fits; it can be shorter than `count`. A reserved name is held for a few minutes, so spawn \
soon. When `personas` is false in the result, there are no names: name your tasks as you did \
before."
}

pub fn parameters() -> Value {
    json!({
        "type": "object",
        "properties": {
            "count": {
                "type": "integer",
                "minimum": 1,
                "maximum": MAX_COUNT,
                "description": "How many names to reserve, 1 to 8."
            },
            "for": {
                "type": "array",
                "maxItems": MAX_COUNT,
                "items": {
                    "type": "object",
                    "properties": {
                        "agent": { "type": "string", "maxLength": MAX_TEXT, "description": "The agent type, such as `task` or `reviewer`." },
                        "task": { "type": "string", "maxLength": MAX_TEXT, "description": "A few words on what the agent will do." }
                    },
                    "additionalProperties": false
                },
                "description": "One entry per name, in order; at most `count` long."
            }
        },
        "required": ["count"],
        "additionalProperties": false
    })
}

fn invalid(message: impl Into<String>) -> ToolError {
    ToolError::new(INVALID_INPUT, message)
}

/// The requested count and one `Spec` per `for` entry. `panels::validate` cannot see inside an
/// array or a range, so the whole shape is checked here.
pub fn parse(args: &Value) -> Result<(usize, Vec<Spec>), ToolError> {
    let object = args
        .as_object()
        .ok_or_else(|| invalid("arguments must be an object"))?;
    if let Some(key) = object.keys().find(|k| *k != "count" && *k != "for") {
        return Err(invalid(format!(
            "arguments.{key} is not allowed; allowed keys: count, for"
        )));
    }
    let count = object
        .get("count")
        .ok_or_else(|| invalid("arguments.count is required"))?
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| (1..=MAX_COUNT).contains(n))
        .ok_or_else(|| {
            invalid(format!(
                "arguments.count must be an integer from 1 to {MAX_COUNT}"
            ))
        })?;
    let specs = match object.get("for") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) if items.len() <= count => {
            items.iter().map(spec).collect::<Result<_, _>>()?
        }
        Some(Value::Array(_)) => {
            return Err(invalid("arguments.for must not be longer than count"))
        }
        Some(_) => return Err(invalid("arguments.for must be an array")),
    };
    Ok((count, specs))
}

fn spec(item: &Value) -> Result<Spec, ToolError> {
    let object = item
        .as_object()
        .ok_or_else(|| invalid("arguments.for items must be objects"))?;
    if let Some(key) = object.keys().find(|k| *k != "agent" && *k != "task") {
        return Err(invalid(format!(
            "arguments.for.{key} is not allowed; allowed keys: agent, task"
        )));
    }
    let text = |key: &str| match object.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.chars().count() <= MAX_TEXT => Ok(Some(s.clone())),
        Some(Value::String(_)) => Err(invalid(format!(
            "arguments.for.{key} must be at most {MAX_TEXT} characters"
        ))),
        Some(_) => Err(invalid(format!("arguments.for.{key} must be a string"))),
    };
    Ok(Spec {
        agent: text("agent")?,
        task: text("task")?,
    })
}

#[cfg(test)]
#[path = "staff_names_schema.test.rs"]
mod tests;
