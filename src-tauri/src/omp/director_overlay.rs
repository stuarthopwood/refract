// Director mode keeps the developer's MCP tools out of reach. `--tools` does not limit MCP tools and
// `--no-tools` would strip Staff of theirs, so the launch denies each MCP tool by exact name
// instead; omp ignores a `mcp__*` wildcard key. The names are not known until omp has connected
// its MCP servers, so they are remembered per Project from the launch before.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;

/// The denied names of one Director launch and the Project they belong to. The file name carries the
/// Project, so two Projects launching together never overwrite each other's file.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Deny {
    pub project: String,
    pub names: BTreeSet<String>,
}

impl Deny {
    pub fn new(project: &str, names: BTreeSet<String>) -> Self {
        Self {
            project: project.to_string(),
            names,
        }
    }
}

/// FNV-1a, because the file name must be the same on every launch and `DefaultHasher` makes no such promise.
fn stable_hash(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    })
}

fn file_name(project: &str) -> String {
    format!("director-mode-approval-{:016x}.yml", stable_hash(project))
}

/// How omp names an MCP tool: `mcp__<server>__<tool>`.
pub const MCP_PREFIX: &str = "mcp__";

/// The most names a developer may opt in to, and the longest one; the Settings write refuses more and
/// a stored list is cut to the same limits on read.
pub const MAX_ALLOW_NAMES: usize = 500;
pub const MAX_ALLOW_NAME_LEN: usize = 256;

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

pub fn path(dir: &Path, project: &str) -> PathBuf {
    dir.join(file_name(project))
}

/// Writes the Project's overlay atomically, unchanged content left alone, and returns its path.
pub async fn write(dir: &Path, deny: &Deny) -> io::Result<PathBuf> {
    let file = path(dir, &deny.project);
    super::token_guard::write_atomic_if_changed(&file, render(&deny.names).as_bytes()).await?;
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
