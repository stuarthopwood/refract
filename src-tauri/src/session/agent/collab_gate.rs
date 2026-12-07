// Remote access capability gate (#1639, FR-341): is an omp collab host surface reported over RPC?

use super::super::commands::is_builtin_source;
use serde_json::Value;

const HOST_COMMAND: &str = "collab";

fn names_collab(name: &str) -> bool {
    name.to_ascii_lowercase().contains("collab")
}

/// Whether the agent's `ready` frame (if seen) names a collab surface. An array lists names; an
/// object lists keys, and a key switched off (`false`/`null`) is not a surface. Any other shape
/// is closed.
fn ready_names_collab(ready: Option<&Value>) -> bool {
    match ready.and_then(|frame| frame.get("capabilities")) {
        Some(Value::Array(names)) => names.iter().filter_map(Value::as_str).any(names_collab),
        Some(Value::Object(map)) => map.iter().any(|(key, value)| {
            names_collab(key) && !matches!(value, Value::Bool(false) | Value::Null)
        }),
        _ => false,
    }
}

/// Only a builtin-source `collab` counts: a file, skill or extension command may be named anything,
/// so its name says nothing about the agent itself.
fn commands_advertise_host(commands: &[Value]) -> bool {
    commands.iter().any(|command| {
        is_builtin_source(command.get("source").and_then(Value::as_str))
            && command
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|name| name.trim_start_matches('/') == HOST_COMMAND)
    })
}

/// True only when the agent itself reports a collab host surface: a builtin `collab` slash command
/// in its raw command list, or a collab capability on its `ready` frame. Never a version compare
/// and never a trial `/collab`; false for every omp that reports neither (all of them up to 19.3.0).
pub fn collab_host_available(ready: Option<&Value>, commands: &[Value]) -> bool {
    ready_names_collab(ready) || commands_advertise_host(commands)
}

#[cfg(test)]
#[path = "collab_gate.test.rs"]
mod tests;
