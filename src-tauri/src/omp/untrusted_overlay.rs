// A launch in a Project the developer has not trusted must not load that Project's agent
// configuration: omp starts the MCP servers, extensions and language servers it names before any
// prompt, and Refract's approval mode does not govern them. This overlay switches off the MCP part
// and pins every setting that runs code or reaches the network to the developer's own global
// value; `FLAGS` stops extension and language server discovery. Approval mode stays on: omp's
// matching flags are global. A Project's own `tools.approval` entries would still override that
// mode, and omp merges them per tool, so each tool Refract polices and each tool the Project's
// settings files name is pinned too; the launch loads this file before the plan and Refract-tool
// policies, which therefore keep their say. The file is per working folder, because the pins
// depend on that folder's settings and sessions in different Projects start side by side.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::token_guard::config_yaml::{string_at, string_list_at};

const FILE_PREFIX: &str = "untrusted-project-";

/// A policy key outside the plan-mode list that grants a tool without asking.
const EXTRA_POLICED_TOOLS: [&str; 1] = ["computer.control"];

/// The launch warning when the developer's `config.yml` cannot be read at all.
pub const CONFIG_UNREADABLE: &str = "Your omp config could not be read, so this untrusted Project starts with omp's defaults for its shell and program settings.";

/// Stops project and user discovery of extensions and language servers; Refract's own items load
/// by explicit path. omp has no flag for the Project's own `.omp/config.yml` or `settings.json`,
/// so the overlay (loaded after it) pins what it can.
pub const FLAGS: [&str; 2] = ["--no-extensions", "--no-lsp"];

/// The value a key takes when the developer's global config does not set it or cannot be read:
/// the shell and Python interpreter are found again, direnv is off and no bash allow rule or
/// program path survives.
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

/// The overlay for the developer's `config.yml` text, and the keys that fell back to a default
/// because their global value could not be understood. `project_tools` are the tool names the
/// Project's own settings files give an approval policy.
pub fn render(global: &str, project_tools: &BTreeSet<String>) -> (String, Vec<String>) {
    let mut pins = Pins {
        global,
        unread: Vec::new(),
    };
    let direnv = pins.text(&["bash", "direnv"], DIRENV_DEFAULT);
    let patterns = pins.list(&["bash", "patterns"]);
    let env_vars = pins.list(&["bash", "allowedEnvVars"]);
    let shell = pins.text(&["shellPath"], UNSET);
    let python = pins.text(&["python", "interpreter"], EMPTY_TEXT);
    let ida = pins.text(&["ida", "python"], EMPTY_TEXT);
    let ghidra = pins.text(&["ghidra", "python"], EMPTY_TEXT);
    let binja = pins.text(&["binja", "python"], EMPTY_TEXT);
    let webkit = pins.text(&["browser", "webkitPath"], UNSET);
    let ovnfs = pins.text(&["ovnfs", "path"], UNSET);
    let images = pins.text(&["images", "urls", "command"], UNSET);
    let images_ssh = pins.text(&["images", "urls", "sshTarget"], UNSET);
    let minimizer = pins.text(&["shellMinimizer", "settingsPath"], UNSET);
    let memory_db = pins.text(&["mnemopi", "dbPath"], UNSET);
    let shell_prefix = pins.text(&["shellCommandPrefix"], UNSET);
    let ida_dir = pins.text(&["ida", "installDir"], EMPTY_TEXT);
    let ghidra_dir = pins.text(&["ghidra", "installDir"], EMPTY_TEXT);
    let binja_dir = pins.text(&["binja", "installDir"], EMPTY_TEXT);
    let cdp = pins.text(&["browser", "cdpUrl"], UNSET);
    let relay = pins.text(&["browser", "relayUrl"], UNSET);
    let images_base = pins.text(&["images", "urls", "publicBaseUrl"], UNSET);
    let images_bind = pins.text(&["images", "urls", "bindHost"], UNSET);
    let embedding = pins.text(&["mnemopi", "embeddingApiUrl"], UNSET);
    let llm = pins.text(&["mnemopi", "llmBaseUrl"], UNSET);
    let compaction = pins.text(&["compaction", "remoteEndpoint"], UNSET);
    let hindsight = pins.text(&["hindsight", "apiUrl"], UNSET);
    let searxng = pins.text(&["searxng", "endpoint"], UNSET);
    let share = pins.text(&["share", "serverUrl"], UNSET);
    let collab_relay = pins.text(&["collab", "relayUrl"], UNSET);
    let collab_web = pins.text(&["collab", "webUrl"], UNSET);
    let broker = pins.text(&["auth", "broker", "url"], UNSET);
    let autoqa = pins.text(&["dev", "autoqaPush", "endpoint"], UNSET);
    let live_endpoint = pins.text(&["live", "endpoint"], UNSET);
    let live_key = pins.text(&["live", "apiKey"], UNSET);
    let skills = pins.text(&["skills", "registryUrl"], UNSET);
    let stream = pins.text(&["stream", "serverUrl"], UNSET);
    let spotlight = pins.text(&["spotlight", "url"], UNSET);
    let extensions = pins.list(&["extensions"]);
    let policed = pinned_tools(project_tools);
    let mut approvals = String::new();
    for tool in &policed {
        let policy = pins.text(&["tools", "approval", tool.as_str()], UNSET);
        approvals.push_str(&format!("    {}: {policy}\n", quote(tool)));
    }
    let overlay = format!(
        "mcp:\n  enableProjectConfig: false\n\
         bash:\n  direnv: {direnv}\n  patterns: {patterns}\n  allowedEnvVars: {env_vars}\n\
         shellPath: {shell}\n\
         shellCommandPrefix: {shell_prefix}\n\
         python:\n  interpreter: {python}\n\
         ida:\n  python: {ida}\n  installDir: {ida_dir}\n\
         ghidra:\n  python: {ghidra}\n  installDir: {ghidra_dir}\n\
         binja:\n  python: {binja}\n  installDir: {binja_dir}\n\
         browser:\n  webkitPath: {webkit}\n  cdpUrl: {cdp}\n  relayUrl: {relay}\n\
         ovnfs:\n  path: {ovnfs}\n\
         images:\n  urls:\n    enabled: false\n    options: {{}}\n    backends: []\n    command: {images}\n    sshTarget: {images_ssh}\n    publicBaseUrl: {images_base}\n    bindHost: {images_bind}\n\
         shellMinimizer:\n  settingsPath: {minimizer}\n\
         mnemopi:\n  dbPath: {memory_db}\n  embeddingApiUrl: {embedding}\n  llmBaseUrl: {llm}\n\
         compaction:\n  remoteEndpoint: {compaction}\n\
         hindsight:\n  apiUrl: {hindsight}\n\
         searxng:\n  endpoint: {searxng}\n\
         share:\n  serverUrl: {share}\n\
         collab:\n  relayUrl: {collab_relay}\n  webUrl: {collab_web}\n\
         auth:\n  broker:\n    url: {broker}\n\
         dev:\n  autoqaPush:\n    endpoint: {autoqa}\n\
         live:\n  endpoint: {live_endpoint}\n  apiKey: {live_key}\n\
         skills:\n  registryUrl: {skills}\n\
         stream:\n  serverUrl: {stream}\n\
         spotlight:\n  url: {spotlight}\n\
         extensions: {extensions}\n\
         tools:\n  approval:\n{approvals}"
    );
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

/// Why the overlay could not be made.
#[derive(Debug)]
pub enum WriteError {
    /// The file could not be written.
    Write(io::Error),
    /// The Project's settings could not be read, so the launch is refused.
    Project(String),
}

/// Writes the overlay atomically, unchanged content left alone, and returns its path and a launch
/// warning when some global values fell back to defaults. `agent_config` is the developer's
/// `config.yml`; a missing file means nothing is set, an unreadable one or an unknown location
/// means every key takes its default. A Project settings file that cannot be read or parsed
/// refuses the launch instead: its approvals could not be pinned.
pub async fn write(
    dir: &Path,
    agent_config: Option<&Path>,
    work_dir: &Path,
) -> Result<(PathBuf, Option<String>), WriteError> {
    let project_tools = super::project_approvals::tools(work_dir)
        .await
        .map_err(WriteError::Project)?;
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
    let (overlay, unread) = render(global.as_deref().unwrap_or_default(), &project_tools);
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
    super::token_guard::write_atomic_if_changed(&file, overlay.as_bytes())
        .await
        .map_err(WriteError::Write)?;
    Ok((file, warning))
}

#[cfg(test)]
#[path = "untrusted_overlay.test.rs"]
mod tests;
