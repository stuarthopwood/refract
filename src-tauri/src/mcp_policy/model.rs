// The policy data: per server, two optional switches where a missing one means on.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerPolicy {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instructions: Option<bool>,
}

impl ServerPolicy {
    pub fn is_enabled(&self) -> bool {
        self.enabled.unwrap_or(true)
    }

    pub fn sends_instructions(&self) -> bool {
        self.instructions.unwrap_or(true)
    }

    fn changes_nothing(&self) -> bool {
        self.is_enabled() && self.sends_instructions()
    }
}

/// Server name to its switches. A server with no entry is on and on.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct McpPolicy {
    pub servers: BTreeMap<String, ServerPolicy>,
}

impl McpPolicy {
    /// True when every server keeps omp's default, so there is nothing to write.
    pub fn changes_nothing(&self) -> bool {
        self.servers.values().all(ServerPolicy::changes_nothing)
    }

    /// What this policy says about `name`: its entry, else on and on.
    pub fn for_server(&self, name: &str) -> ServerPolicy {
        self.servers.get(name).copied().unwrap_or_default()
    }
}

/// A Project's entry for a server replaces the global entry whole; a server it does not name
/// keeps the global default.
pub fn effective(global: &McpPolicy, project: Option<&McpPolicy>) -> McpPolicy {
    let mut servers = global.servers.clone();
    if let Some(project) = project {
        servers.extend(project.servers.iter().map(|(k, v)| (k.clone(), *v)));
    }
    McpPolicy { servers }
}

#[cfg(test)]
#[path = "model.test.rs"]
mod tests;
