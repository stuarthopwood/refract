// The server rows the Settings list shows (#2155). Built from the user's own MCP files, the latest
// tool list and the effective policy. A row carries a name, flags and a fixed reason string: never
// a command, an env value, a header or a token, so a reply cannot leak one.

use std::collections::BTreeSet;

use serde::Serialize;

use super::apply::{ALLOWLIST_REASON, PROJECT_CONFIG_OFF_REASON};
use super::model::McpPolicy;
use super::tool_counts::ToolCounts;
use super::user_servers::UserServers;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerRow {
    pub name: String,
    /// False for a server seen only in a Session's tool list: it has no entry to copy.
    pub from_native_files: bool,
    /// `None` is "unknown": no Session has reported a tool list yet.
    pub tool_count: Option<usize>,
    pub enabled: bool,
    pub instructions: bool,
    /// Why a switch cannot take effect for this server, or `None`.
    pub unavailable_reason: Option<&'static str>,
}

/// One row per server named by the user's files, the tool list or `policy`, sorted by name.
pub fn build(policy: &McpPolicy, user: &UserServers, counts: &ToolCounts) -> Vec<ServerRow> {
    let names: BTreeSet<String> = user
        .servers
        .keys()
        .cloned()
        .chain(counts.servers())
        .chain(policy.servers.keys().cloned())
        .collect();
    let blocker = if !user.allowlist.is_empty() {
        Some(ALLOWLIST_REASON)
    } else if !user.project_config_enabled {
        Some(PROJECT_CONFIG_OFF_REASON)
    } else {
        None
    };
    names
        .into_iter()
        .map(|name| {
            let server = policy.for_server(&name);
            let from_native_files = user.servers.contains_key(&name);
            ServerRow {
                tool_count: counts.count(&name),
                enabled: server.is_enabled(),
                instructions: server.sends_instructions(),
                unavailable_reason: blocker.filter(|_| from_native_files),
                from_native_files,
                name,
            }
        })
        .collect()
}

#[cfg(test)]
#[path = "rows.test.rs"]
mod tests;
