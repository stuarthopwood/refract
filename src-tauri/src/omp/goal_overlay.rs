// Goal mode (#1865): omp's `goal` RPC needs `goal.enabled` and an `rpc` continuation mode, which the
// user's own config may not carry. A launch `--config` overlay pins both without touching that config.

use std::io;
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "goal-mode.yml";

pub fn render() -> String {
    String::from("goal:\n  enabled: true\n  continuationModes:\n    - rpc\n")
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
#[path = "goal_overlay.test.rs"]
mod tests;
