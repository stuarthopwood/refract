// Per-server MCP tool counts from the most recent running Session's tool list (#2155). omp names
// an MCP tool `mcp__<server>__<tool>`; a server whose name holds `__` would split early, which only
// costs it a wrong count in a row that is already labelled as informational.

use std::collections::BTreeMap;
use std::sync::Mutex;

use serde_json::Value;

const PREFIX: &str = "mcp__";

/// Tool counts keyed by server name. `None` until some Session has reported its list.
#[derive(Default)]
pub struct ToolCounts {
    latest: Mutex<Option<BTreeMap<String, usize>>>,
}

impl ToolCounts {
    /// Replaces the counts from `get_state` data. A state with no tool list changes nothing, so
    /// one odd reply never wipes the last good counts.
    pub fn record_from_state(&self, state: &Value) {
        let Some(list) = state.get("dumpTools").and_then(Value::as_array) else {
            return;
        };
        let names = list.iter().filter_map(|tool| match tool {
            Value::String(name) => Some(name.as_str()),
            other => other.get("name").and_then(Value::as_str),
        });
        let counts = count_by_server(names);
        *self.latest.lock().unwrap_or_else(|e| e.into_inner()) = Some(counts);
    }

    /// The server's tool count, `None` (shown as "unknown") before any Session has run. A server
    /// the list does not mention counts zero once a list exists.
    pub fn count(&self, server: &str) -> Option<usize> {
        let latest = self.latest.lock().unwrap_or_else(|e| e.into_inner());
        latest
            .as_ref()
            .map(|counts| counts.get(server).copied().unwrap_or(0))
    }

    /// Every server named in the latest list, for rows that exist only there.
    pub fn servers(&self) -> Vec<String> {
        let latest = self.latest.lock().unwrap_or_else(|e| e.into_inner());
        latest
            .as_ref()
            .map(|counts| counts.keys().cloned().collect())
            .unwrap_or_default()
    }
}

/// The process-wide counts, fed by every launch.
pub fn global() -> &'static ToolCounts {
    static COUNTS: ToolCounts = ToolCounts {
        latest: Mutex::new(None),
    };
    &COUNTS
}

fn count_by_server<'a>(names: impl Iterator<Item = &'a str>) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for name in names {
        let Some(rest) = name.strip_prefix(PREFIX) else {
            continue;
        };
        let server = rest.split_once("__").map_or(rest, |(server, _)| server);
        if !server.is_empty() {
            *counts.entry(server.to_string()).or_insert(0) += 1;
        }
    }
    counts
}

#[cfg(test)]
#[path = "tool_counts.test.rs"]
mod tests;
