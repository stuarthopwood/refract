// A launch in a Project the developer has not trusted must not load that Project's agent
// configuration: omp starts the MCP servers, hooks, extensions and language servers it names before
// any prompt, and Refract's approval mode does not govern them. This overlay switches off the MCP
// part and the project settings that name a program or pre-approve commands; `FLAGS` stops
// discovery of the rest.

use std::io;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "untrusted-project.yml";

/// Stops project and user discovery of hooks, extensions, language servers, skills, rules and
/// context files; Refract's own items load by explicit path. omp has no flag for the Project's own
/// `.omp/config.yml` or `settings.json`, so the overlay (loaded after it) resets what it can.
pub const FLAGS: [&str; 5] = [
    "--no-extensions",
    "--no-lsp",
    "--no-skills",
    "--no-rules",
    "--no-context-files",
];

/// A launch overlay replaces the Project's value and the user's own global one alike, so each reset
/// is omp's empty default: the shell and Python interpreter are found again, direnv is off and no
/// bash allow rule or program path survives. `bash` and `eval` always ask, so a Project cannot
/// pre-approve them. Other tools' `tools.approval` entries cannot be listed here and a Project can
/// still loosen them; Refract's approval mode is the control for those.
const OVERLAY: &str = "\
mcp:
  enableProjectConfig: false
tools:
  approval:
    bash: prompt
    eval: prompt
bash:
  direnv: \"off\"
  patterns: []
  allowedEnvVars: []
shellPath: null
python:
  interpreter: \"\"
ida:
  python: \"\"
ghidra:
  python: \"\"
binja:
  python: \"\"
browser:
  webkitPath: null
ovnfs:
  path: null
images:
  urls:
    command: null
extensions: []
";

pub fn render() -> String {
    OVERLAY.to_string()
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Writes the overlay atomically, unchanged content left alone, and returns its path.
pub async fn write(dir: &Path) -> io::Result<PathBuf> {
    let file = path(dir);
    super::token_guard::write_atomic_if_changed(&file, render().as_bytes()).await?;
    Ok(file)
}

#[cfg(test)]
#[path = "untrusted_overlay.test.rs"]
mod tests;
