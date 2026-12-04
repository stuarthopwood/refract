// A launch in a Project the developer has not trusted must not load that Project's agent
// configuration: omp starts the MCP servers, hooks and extensions it names before any prompt, and
// Refract's approval mode does not govern them. This overlay switches the MCP part off; the
// launch also passes `--no-extensions` (`process_args.rs`) for the hooks and extensions.

use std::io;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "untrusted-project.yml";

/// Stops project and user hook and extension discovery; Refract's own items load by explicit path.
pub const NO_EXTENSIONS_FLAG: &str = "--no-extensions";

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
