// Remote access capability gate (#1639, FR-341): is an omp collab host surface reported over RPC?

use serde_json::Value;

const HOST_COMMAND: &str = "collab";

fn names_collab(name: &str) -> bool {
    name.to_ascii_lowercase().contains("collab")
}

/// Whether the agent's `ready` capabilities name a collab surface. An array lists names; an object
/// lists keys, and a key switched off (`false`/`null`) is not a surface. Any other shape is closed.
fn ready_names_collab(ready: &Value) -> bool {
    match ready.get("capabilities") {
        Some(Value::Array(names)) => names.iter().filter_map(Value::as_str).any(names_collab),
        Some(Value::Object(map)) => map.iter().any(|(key, value)| {
            names_collab(key) && !matches!(value, Value::Bool(false) | Value::Null)
        }),
        _ => false,
    }
}

fn commands_advertise_host(commands: &[Value]) -> bool {
    commands.iter().any(|command| {
        command
            .get("name")
            .and_then(Value::as_str)
            .is_some_and(|name| name.trim_start_matches('/') == HOST_COMMAND)
    })
}

/// True only when the agent itself reports a collab host surface: a `collab` slash command in its
/// raw command list, or a collab capability on its `ready` frame. Never a version compare and
/// never a trial `/collab`; false for every omp that reports neither (all of them up to 19.3.0).
pub fn collab_host_available(ready: Option<&Value>, commands: &[Value]) -> bool {
    ready.is_some_and(ready_names_collab) || commands_advertise_host(commands)
}

#[cfg(test)]
#[path = "collab_gate.test.rs"]
mod tests;
