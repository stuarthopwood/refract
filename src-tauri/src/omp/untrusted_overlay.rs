// An untrusted Project's agent configuration must not run: omp starts the MCP servers, extensions
// and language servers it names before any prompt. This overlay pins every setting that runs code
// or reaches the network to the developer's own value, and `FLAGS` stops extension and language
// server discovery. A Project's `tools.approval` entries would override approval mode and merge
// per tool, so every tool Refract polices or the Project names is pinned too. The file is per
// working folder because Sessions in different Projects start side by side.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::token_guard::config_yaml::{string_at, string_list_at};

const FILE_PREFIX: &str = "untrusted-project-";

/// Policy keys outside the plan-mode list that grant a tool without asking.
const EXTRA_POLICED_TOOLS: [&str; 1] = ["computer.control"];

/// The launch warning when the developer's `config.yml` cannot be read at all.
pub const CONFIG_UNREADABLE: &str = "Your omp config could not be read, so this untrusted Project starts with omp's defaults for its shell and program settings.";

/// Stops project and user discovery of extensions and language servers; Refract's own items load
/// by explicit path. omp has no flag for the Project's own `.omp/config.yml` or `settings.json`,
/// so the overlay (loaded after it) pins what it can.
pub const FLAGS: [&str; 2] = ["--no-extensions", "--no-lsp"];

/// The value a key takes when no global value exists or it cannot be read.
const DIRENV_DEFAULT: &str = "\"off\"";
const EMPTY_TEXT: &str = "\"\"";
const UNSET: &str = "null";

/// Reads the developer's global values and records the keys it could not understand.
struct Pins<'a> {
    global: &'a str,
    unread: Vec<String>,
}

impl Pins<'_> {
    fn note(&mut self, path: &[&str], why: &str) {
        log::warn!("untrusted overlay: {} not read: {why}", path.join("."));
        self.unread.push(path.join("."));
    }

    /// A YAML scalar: the developer's text, or `default`.
    fn text(&mut self, path: &[&str], default: &str) -> String {
        match string_at(self.global, path) {
            Ok(Some(value)) => quote(&value),
            Ok(None) => default.to_string(),
            Err(why) => {
                self.note(path, &why);
                default.to_string()
            }
        }
    }

    /// A YAML flow list: the developer's entries, or empty.
    fn list(&mut self, path: &[&str]) -> String {
        match string_list_at(self.global, path) {
            Ok(items) => serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string()),
            Err(why) => {
                self.note(path, &why);
                "[]".to_string()
            }
        }
    }
}

/// JSON strings are valid YAML double-quoted scalars, so a Windows path needs no hand escaping.
fn quote(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| EMPTY_TEXT.to_string())
}

/// Every tool whose approval policy the overlay pins: the ones Refract polices and the ones the
/// Project's settings files name.
pub fn pinned_tools(project_tools: &BTreeSet<String>) -> BTreeSet<String> {
    super::plan_overlay::policed_tools()
        .chain(EXTRA_POLICED_TOOLS)
        .map(String::from)
        .chain(project_tools.iter().cloned())
        .collect()
}

/// How one pinned key takes its value.
enum Pin {
    /// The developer's scalar, or this default.
    Text(&'static str),
    /// The developer's list, or empty.
    List,
    /// Never the developer's value.
    Fixed(&'static str),
}

/// Every pinned key in listing order, with keys of one parent adjacent.
const PINS: &[(&[&str], Pin)] = &[
    (&["mcp", "enableProjectConfig"], Pin::Fixed("false")),
    (&["bash", "direnv"], Pin::Text(DIRENV_DEFAULT)),
    (&["bash", "patterns"], Pin::List),
    (&["bash", "allowedEnvVars"], Pin::List),
    (&["shellPath"], Pin::Text(UNSET)),
    (&["shellCommandPrefix"], Pin::Text(UNSET)),
    (&["python", "interpreter"], Pin::Text(EMPTY_TEXT)),
    (&["ida", "python"], Pin::Text(EMPTY_TEXT)),
    (&["ida", "installDir"], Pin::Text(EMPTY_TEXT)),
    (&["ghidra", "python"], Pin::Text(EMPTY_TEXT)),
    (&["ghidra", "installDir"], Pin::Text(EMPTY_TEXT)),
    (&["binja", "python"], Pin::Text(EMPTY_TEXT)),
    (&["binja", "installDir"], Pin::Text(EMPTY_TEXT)),
    (&["browser", "webkitPath"], Pin::Text(UNSET)),
    (&["browser", "cdpUrl"], Pin::Text(UNSET)),
    (&["browser", "relayUrl"], Pin::Text(UNSET)),
    (&["ovnfs", "path"], Pin::Text(UNSET)),
    (&["images", "urls", "enabled"], Pin::Fixed("false")),
    (&["images", "urls", "options"], Pin::Fixed("{}")),
    (&["images", "urls", "backends"], Pin::Fixed("[]")),
    (&["images", "urls", "command"], Pin::Text(UNSET)),
    (&["images", "urls", "sshTarget"], Pin::Text(UNSET)),
    (&["images", "urls", "publicBaseUrl"], Pin::Text(UNSET)),
    (&["images", "urls", "bindHost"], Pin::Text(UNSET)),
    (&["shellMinimizer", "settingsPath"], Pin::Text(UNSET)),
    (&["mnemopi", "dbPath"], Pin::Text(UNSET)),
    (&["mnemopi", "embeddingApiUrl"], Pin::Text(UNSET)),
    (&["mnemopi", "llmBaseUrl"], Pin::Text(UNSET)),
    (&["compaction", "remoteEndpoint"], Pin::Text(UNSET)),
    (&["hindsight", "apiUrl"], Pin::Text(UNSET)),
    (&["searxng", "endpoint"], Pin::Text(UNSET)),
    (&["share", "serverUrl"], Pin::Text(UNSET)),
    (&["collab", "relayUrl"], Pin::Text(UNSET)),
    (&["collab", "webUrl"], Pin::Text(UNSET)),
    (&["auth", "broker", "url"], Pin::Text(UNSET)),
    (&["dev", "autoqaPush", "endpoint"], Pin::Text(UNSET)),
    (&["live", "endpoint"], Pin::Text(UNSET)),
    (&["live", "apiKey"], Pin::Text(UNSET)),
    (&["skills", "registryUrl"], Pin::Text(UNSET)),
    (&["stream", "serverUrl"], Pin::Text(UNSET)),
    (&["spotlight", "url"], Pin::Text(UNSET)),
    (&["extensions"], Pin::List),
];

/// The overlay for the developer's `config.yml` text, and the keys that fell back to a default
/// because their global value could not be understood. `project_tools` are the tool names the
/// Project's own settings files give an approval policy.
pub fn render(global: &str, project_tools: &BTreeSet<String>) -> (String, Vec<String>) {
    let mut pins = Pins {
        global,
        unread: Vec::new(),
    };
    let mut overlay = String::new();
    let mut open: &[&str] = &[];
    for (path, pin) in PINS {
        let (key, parents) = path.split_last().expect("every pin names a key");
        let shared = open
            .iter()
            .zip(parents.iter())
            .take_while(|(a, b)| a == b)
            .count();
        for (depth, name) in parents.iter().enumerate().skip(shared) {
            overlay.push_str(&format!("{}{name}:\n", "  ".repeat(depth)));
        }
        open = parents;
        let value = match pin {
            Pin::Text(default) => pins.text(path, default),
            Pin::List => pins.list(path),
            Pin::Fixed(value) => (*value).to_string(),
        };
        overlay.push_str(&format!("{}{key}: {value}\n", "  ".repeat(parents.len())));
    }
    overlay.push_str("tools:\n  approval:\n");
    for tool in &pinned_tools(project_tools) {
        let policy = pins.text(&["tools", "approval", tool.as_str()], UNSET);
        overlay.push_str(&format!("    {}: {policy}\n", quote(tool)));
    }
    (overlay, pins.unread)
}

pub fn path(dir: &Path, work_dir: &Path) -> PathBuf {
    let digest = Sha256::digest(work_dir.to_string_lossy().as_bytes());
    let id: String = digest[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    dir.join(format!("{FILE_PREFIX}{id}.yml"))
}

/// Writes the overlay atomically, unchanged content left alone, and returns its path and a launch
/// warning when some global values fell back to defaults. `agent_config` is the developer's
/// `config.yml`; a missing file means nothing is set, an unreadable one or an unknown location
/// means every key takes its default. `project_tools` come from the same read of the Project's
/// settings files that arms the watch, so the pins and the watch cannot disagree.
pub async fn write(
    dir: &Path,
    agent_config: Option<&Path>,
    work_dir: &Path,
    project_tools: &BTreeSet<String>,
) -> io::Result<(PathBuf, Option<String>)> {
    let global = match agent_config {
        None => None,
        Some(config) => match tokio::fs::read_to_string(config).await {
            Ok(text) => Some(text),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Some(String::new()),
            Err(err) => {
                log::warn!("untrusted overlay: omp config unreadable: {err}");
                None
            }
        },
    };
    let (overlay, unread) = render(global.as_deref().unwrap_or_default(), project_tools);
    let warning = if global.is_none() {
        Some(CONFIG_UNREADABLE.to_string())
    } else if unread.is_empty() {
        None
    } else {
        Some(format!(
            "These omp settings could not be read, so this untrusted Project starts with omp's defaults for them: {}.",
            unread.join(", ")
        ))
    };
    let file = path(dir, work_dir);
    super::token_guard::write_atomic_if_changed(&file, overlay.as_bytes()).await?;
    Ok((file, warning))
}

#[cfg(test)]
#[path = "untrusted_overlay.test.rs"]
mod tests;
