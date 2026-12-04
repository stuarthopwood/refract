// A launch in a Project the developer has not trusted must not load that Project's agent
// configuration: omp starts the MCP servers, hooks, extensions and language servers it names before
// any prompt, and Refract's approval mode does not govern them. This overlay switches the MCP part
// off; `FLAGS` stops discovery of the rest.

use std::io;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "untrusted-project.yml";

/// Stops project and user discovery of hooks, extensions, language servers, skills, rules and
/// context files; Refract's own items load by explicit path. omp has no flag for the Project's own
/// `.omp/config.yml` or `settings.json`, so only the MCP part of it is switched off, by the overlay.
pub const FLAGS: [&str; 5] = [
    "--no-extensions",
    "--no-lsp",
    "--no-skills",
    "--no-rules",
    "--no-context-files",
];

pub fn render() -> String {
    String::from("mcp:\n  enableProjectConfig: false\n")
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
