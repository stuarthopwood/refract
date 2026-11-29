// Global default MCP policy (#2155); split out for the file-size cap (#806). The per-Project
// override lives on `Repository`.
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};
use crate::mcp_policy::{McpPolicy, ServerPolicy};

pub(super) const KEY: &str = "mcpPolicy";

/// A missing or non-object value reads as no policy; an entry that is not a pair of optional
/// booleans is skipped, so one bad entry never drops the rest.
pub(super) fn parse(object: &Map<String, Value>) -> McpPolicy {
    let Some(Value::Object(entries)) = object.get(KEY) else {
        return McpPolicy::default();
    };
    let servers = entries
        .iter()
        .filter_map(|(name, entry)| {
            let policy = serde_json::from_value::<ServerPolicy>(entry.clone()).ok()?;
            Some((name.clone(), policy))
        })
        .collect();
    McpPolicy { servers }
}

/// An empty policy writes no key, so a file that never set one stays as it was.
pub(super) fn write(map: &mut Map<String, Value>, settings: &Settings) {
    if settings.mcp_policy.servers.is_empty() {
        return;
    }
    let value = serde_json::to_value(&settings.mcp_policy).expect("McpPolicy serialises");
    map.insert(KEY.to_string(), value);
}

/// Which of a server's two switches a call sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Switch {
    Enabled,
    Instructions,
}

impl Switch {
    pub fn from_wire(value: &str) -> Option<Self> {
        match value {
            "enabled" => Some(Self::Enabled),
            "instructions" => Some(Self::Instructions),
            _ => None,
        }
    }
}

/// `policy` with one switch of `server` set. The other switch is read from `seed`, so a Project
/// that flips one switch keeps the global value of the other. A global default drops an entry
/// that is back to on and on; a Project override keeps it, because "on" can differ from global.
pub fn with_switch(
    policy: &McpPolicy,
    seed: &McpPolicy,
    server: &str,
    switch: Switch,
    value: bool,
    keep_defaults: bool,
) -> McpPolicy {
    let mut entry = policy
        .servers
        .get(server)
        .copied()
        .unwrap_or_else(|| seed.for_server(server));
    match switch {
        Switch::Enabled => entry.enabled = Some(value),
        Switch::Instructions => entry.instructions = Some(value),
    }
    if !keep_defaults {
        entry.enabled = entry.enabled.filter(|on| !on);
        entry.instructions = entry.instructions.filter(|on| !on);
    }
    let mut next = policy.clone();
    if !keep_defaults && entry == ServerPolicy::default() {
        next.servers.remove(server);
    } else {
        next.servers.insert(server.to_string(), entry);
    }
    next
}

impl SettingsStore {
    /// Replaces the global default MCP policy.
    pub async fn set_mcp_policy(&mut self, policy: McpPolicy) -> std::io::Result<Settings> {
        let next = Settings {
            mcp_policy: policy,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "mcp_policy.test.rs"]
mod tests;
