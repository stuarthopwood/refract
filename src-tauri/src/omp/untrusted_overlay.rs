// A launch in a Project the developer has not trusted must not load that Project's agent
// configuration: omp starts the MCP servers, extensions and language servers it names before any
// prompt, and Refract's approval mode does not govern them. This overlay switches off the MCP part
// and pins the settings that run code to the developer's own global values; `FLAGS` stops
// extension and language server discovery. The developer's own context files, rules, skills and
// Approval mode stay on: omp's matching flags are global and `tools.approval` would override it.

use std::io;
use std::path::{Path, PathBuf};

use super::token_guard::config_yaml::{string_at, string_list_at};

const FILE_NAME: &str = "untrusted-project.yml";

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

/// The overlay for the developer's `config.yml` text, and the keys that fell back to a default
/// because their global value could not be understood.
pub fn render(global: &str) -> (String, Vec<String>) {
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
    let extensions = pins.list(&["extensions"]);
    let overlay = format!(
        "mcp:\n  enableProjectConfig: false\n\
         bash:\n  direnv: {direnv}\n  patterns: {patterns}\n  allowedEnvVars: {env_vars}\n\
         shellPath: {shell}\n\
         python:\n  interpreter: {python}\n\
         ida:\n  python: {ida}\n\
         ghidra:\n  python: {ghidra}\n\
         binja:\n  python: {binja}\n\
         browser:\n  webkitPath: {webkit}\n\
         ovnfs:\n  path: {ovnfs}\n\
         images:\n  urls:\n    enabled: false\n    options: {{}}\n    backends: []\n    command: {images}\n    sshTarget: {images_ssh}\n\
         shellMinimizer:\n  settingsPath: {minimizer}\n\
         mnemopi:\n  dbPath: {memory_db}\n\
         extensions: {extensions}\n"
    );
    (overlay, pins.unread)
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Writes the overlay atomically, unchanged content left alone, and returns its path and a launch
/// warning when some global values fell back to defaults. `agent_config` is the developer's
/// `config.yml`; a missing file means nothing is set, an unreadable one or an unknown location
/// means every key takes its default.
pub async fn write(
    dir: &Path,
    agent_config: Option<&Path>,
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
    let (overlay, unread) = render(global.as_deref().unwrap_or_default());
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
    let file = path(dir);
    super::token_guard::write_atomic_if_changed(&file, overlay.as_bytes()).await?;
    Ok((file, warning))
}

#[cfg(test)]
#[path = "untrusted_overlay.test.rs"]
mod tests;
