// Builds the worktree file's `mcpServers` from the effective policy and the user's entries.
// It never emits `disabledServers` or `enabledServers`: omp reads those only from the user file.

use serde_json::{json, Map, Value};

use super::model::McpPolicy;
use super::user_servers::UserServers;

pub const ALLOWLIST_REASON: &str =
    "Your omp MCP settings use enabledServers, which a Project file cannot override";
pub const PROJECT_CONFIG_OFF_REASON: &str =
    "omp's mcp.enableProjectConfig is off, so omp ignores .omp/mcp.json";

/// omp requires `command` or `url` on every entry (`capability/mcp.ts:117`); a disabled server
/// is never launched, so this value is never run.
pub const PLACEHOLDER_COMMAND: &str = "refract-mcp-disabled";

/// Why omp would ignore the worktree file's entry for `name`, or `None` when it takes effect.
/// A non-empty allowlist blocks only the servers it names (FR-243); a project config that is off
/// blocks every server.
pub fn blocker(user: &UserServers, name: &str) -> Option<&'static str> {
    if !user.project_config_enabled {
        Some(PROJECT_CONFIG_OFF_REASON)
    } else if user.allowlist.contains(name) {
        Some(ALLOWLIST_REASON)
    } else {
        None
    }
}

/// Every entry the policy asks for, whether or not omp would honour it.
pub fn wanted(policy: &McpPolicy, user: &UserServers) -> Map<String, Value> {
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
    servers
}

/// The file content for the entries omp will honour, or `None` when there are none and no file
/// should exist.
pub fn render(policy: &McpPolicy, user: &UserServers) -> Option<Value> {
    let mut servers = wanted(policy, user);
    servers.retain(|name, _| blocker(user, name).is_none());
    (!servers.is_empty()).then(|| json!({ "mcpServers": servers }))
}

#[cfg(test)]
#[path = "render.test.rs"]
mod tests;
