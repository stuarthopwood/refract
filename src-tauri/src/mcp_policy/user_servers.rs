// The user's own MCP servers as omp reads them. Read-only: the entries (env and headers included)
// stay in memory and are never logged, so `Debug` prints names only.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::path::Path;

use serde_json::Value;
use tokio::io::AsyncReadExt;

/// omp's order: a later file wins for a server both name.
const FILE_NAMES: [&str; 2] = ["mcp.json", ".mcp.json"];
/// A server list is a few kilobytes; a larger file is not one.
const MAX_BYTES: u64 = 1024 * 1024;

#[derive(Default, Clone)]
pub struct UserServers {
    /// Raw entry per server name, copied verbatim into the worktree file when needed.
    pub servers: BTreeMap<String, Value>,
    /// The user's `disabledServers`. Read for display; Refract never writes it.
    pub disabled: BTreeSet<String>,
    /// The user's `enabledServers` allowlist, which omp applies before the worktree file.
    pub allowlist: BTreeSet<String>,
    /// omp's `mcp.enableProjectConfig`; off makes omp ignore the worktree file.
    pub project_config_enabled: bool,
    /// Why a file was skipped. Holds no file content.
    pub notices: Vec<String>,
}

impl fmt::Debug for UserServers {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UserServers")
            .field("servers", &self.servers.keys().collect::<Vec<_>>())
            .field("disabled", &self.disabled)
            .field("allowlist", &self.allowlist)
            .field("project_config_enabled", &self.project_config_enabled)
            .field("notices", &self.notices)
            .finish()
    }
}

/// Reads both server files and the project-config switch from `agent_dir`. A missing, oversized,
/// non-regular or malformed file is skipped; it never fails the read.
pub async fn read(agent_dir: &Path) -> UserServers {
    let mut out = UserServers {
        project_config_enabled: true,
        ..UserServers::default()
    };
    for name in FILE_NAMES {
        match read_capped(&agent_dir.join(name)).await {
            Ok(None) => {}
            Ok(Some(bytes)) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(Value::Object(file)) => merge(&mut out, &file),
                _ => out
                    .notices
                    .push(format!("Skipped {name}: not a JSON object")),
            },
            Err(()) => out
                .notices
                .push(format!("Skipped {name}: could not be read")),
        }
    }
    if let Ok(Some(bytes)) = read_capped(&agent_dir.join("config.yml")).await {
        out.project_config_enabled = project_config_enabled(&String::from_utf8_lossy(&bytes));
    }
    out
}

fn merge(out: &mut UserServers, file: &serde_json::Map<String, Value>) {
    if let Some(Value::Object(servers)) = file.get("mcpServers") {
        for (name, entry) in servers {
            out.servers.insert(name.clone(), entry.clone());
        }
    }
    out.disabled.extend(names(file.get("disabledServers")));
    out.allowlist.extend(names(file.get("enabledServers")));
}

fn names(list: Option<&Value>) -> impl Iterator<Item = String> + '_ {
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_string))
}

/// `Ok(None)` for a missing file; `Err` for a link, a special file, an oversized file or an I/O error.
async fn read_capped(path: &Path) -> Result<Option<Vec<u8>>, ()> {
    match tokio::fs::symlink_metadata(path).await {
        Ok(meta) if meta.file_type().is_file() => {}
        Ok(_) => return Err(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    }
    let file = tokio::fs::File::open(path).await.map_err(|_| ())?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| ())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(());
    }
    Ok(Some(bytes))
}

/// `mcp.enableProjectConfig` from omp's `config.yml`, on unless it says `false`.
fn project_config_enabled(text: &str) -> bool {
    let mut in_mcp = false;
    for line in text.lines() {
        let body = line.trim_start();
        if body.is_empty() || body.starts_with('#') {
            continue;
        }
        let indent = line.len() - body.len();
        let Some((key, value)) = body.split_once(':') else {
            continue;
        };
        let key = key.trim().trim_matches(['"', '\'']);
        if indent == 0 {
            in_mcp = key == "mcp" && value.trim().is_empty();
            if key == "mcp.enableProjectConfig" {
                return !is_false(value);
            }
        } else if in_mcp && key == "enableProjectConfig" {
            return !is_false(value);
        }
    }
    true
}

fn is_false(value: &str) -> bool {
    let value = value.split(" #").next().unwrap_or("");
    value
        .trim()
        .trim_matches(['"', '\''])
        .eq_ignore_ascii_case("false")
}

#[cfg(test)]
#[path = "user_servers.test.rs"]
mod tests;
