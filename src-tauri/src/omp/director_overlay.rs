// Director mode keeps the developer's MCP tools out of reach (#2672, ADR 0025). `--tools` does not
// limit MCP tools and `--no-tools` would strip Staff of theirs, so the launch denies each MCP tool
// by exact name instead; omp ignores a `mcp__*` wildcard key. The names are not known until omp has
// connected its MCP servers, so they are remembered per Project from the launch before.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;

const FILE_NAME: &str = "director-mode-approval.yml";

/// How omp names an MCP tool: `mcp__<server>__<tool>`.
pub const MCP_PREFIX: &str = "mcp__";

/// The MCP tool names in `get_state` data's `dumpTools`, which holds names or objects with a `name`.
pub fn mcp_names(state: &Value) -> BTreeSet<String> {
    let Some(list) = state.get("dumpTools").and_then(Value::as_array) else {
        return BTreeSet::new();
    };
    list.iter()
        .filter_map(|tool| match tool {
            Value::String(name) => Some(name.as_str()),
            other => other.get("name").and_then(Value::as_str),
        })
        .filter(|name| name.starts_with(MCP_PREFIX))
        .map(str::to_string)
        .collect()
}

/// The names the overlay denies: every remembered MCP tool except those the developer opted in.
pub fn denied(remembered: &BTreeSet<String>, allow: &BTreeSet<String>) -> BTreeSet<String> {
    remembered.difference(allow).cloned().collect()
}

/// One `deny` per name. Names are quoted, so a server name with a colon or a space cannot break the file.
pub fn render(denied: &BTreeSet<String>) -> String {
    let mut out = String::from("tools:\n  approval:\n");
    for name in denied {
        let key = serde_json::to_string(name).unwrap_or_default();
        out.push_str(&format!("    {key}: deny\n"));
    }
    out
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Writes the overlay atomically, unchanged content left alone, and returns its path.
pub async fn write(dir: &Path, denied: &BTreeSet<String>) -> io::Result<PathBuf> {
    let file = path(dir);
    super::token_guard::write_atomic_if_changed(&file, render(denied).as_bytes()).await?;
    Ok(file)
}

static NAMES: Mutex<BTreeMap<String, BTreeSet<String>>> = Mutex::new(BTreeMap::new());

/// The MCP tool names a Project's last Director launch saw; `None` until one has run. An empty set
/// means the launch found no MCP tools, which is an answer, not a gap.
pub fn remembered(project: &str) -> Option<BTreeSet<String>> {
    let names = NAMES.lock().unwrap_or_else(|e| e.into_inner());
    names.get(project).cloned()
}

/// Adds `seen` to the Project's names. Names are never dropped: a server that is down for one
/// launch comes back with its tools, and they must still be denied.
pub fn remember(project: &str, seen: &BTreeSet<String>) {
    let mut names = NAMES.lock().unwrap_or_else(|e| e.into_inner());
    names
        .entry(project.to_string())
        .or_default()
        .extend(seen.iter().cloned());
}

#[cfg(test)]
#[path = "director_overlay.test.rs"]
mod tests;
