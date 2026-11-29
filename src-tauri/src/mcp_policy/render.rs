// Builds the worktree file's `mcpServers` from the effective policy and the user's entries.
// It never emits `disabledServers` or `enabledServers`: omp reads those only from the user file.

use serde_json::{json, Map, Value};

use super::model::McpPolicy;
use super::user_servers::UserServers;

/// omp requires `command` or `url` on every entry (`capability/mcp.ts:117`); a disabled server
/// is never launched, so this value is never run.
pub const PLACEHOLDER_COMMAND: &str = "refract-mcp-disabled";

/// The file content, or `None` when the policy changes nothing and no file should exist.
pub fn render(policy: &McpPolicy, user: &UserServers) -> Option<Value> {
    let mut servers = Map::new();
    for (name, server) in &policy.servers {
        if !server.is_enabled() {
            servers.insert(
                name.clone(),
                json!({ "enabled": false, "command": PLACEHOLDER_COMMAND }),
            );
        } else if !server.sends_instructions() {
            // A server known only from a tool list has no entry to copy, so it gets no toggle.
            if let Some(Value::Object(entry)) = user.servers.get(name) {
                let mut copy = entry.clone();
                copy.insert("instructions".into(), Value::Bool(false));
                servers.insert(name.clone(), Value::Object(copy));
            }
        }
    }
    (!servers.is_empty()).then(|| json!({ "mcpServers": servers }))
}

#[cfg(test)]
#[path = "render.test.rs"]
mod tests;
