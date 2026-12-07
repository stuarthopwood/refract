// omp offers no switch to stop a Project's custom tools from loading, and they are programs that
// run at startup. So a launch that must not load Project config refuses to start while the
// working folder holds any of them.

use std::io;
use std::path::{Path, PathBuf};

/// Where omp scans a working folder for custom tools, relative to that folder: its own and each
/// other agent's `tools` folder, plus the Project plugin registry that points at more of them.
const TOOL_LOCATIONS: [&str; 5] = [
    ".omp/tools",
    ".claude/tools",
    ".codex/tools",
    ".opencode/tools",
    ".omp/plugins/installed_plugins.json",
];

/// Whether a failed probe means the location does not exist. Any other failure (permissions, a
/// path component that is not a folder) leaves the contents unknown, and unknown counts as holding
/// tools.
fn is_absent(err: &io::Error) -> bool {
    err.kind() == io::ErrorKind::NotFound
}

/// The first location in `work_dir` that holds tools, as the path relative to it. An empty folder
/// or file loads nothing, so it does not count; one that cannot be read counts, because the
/// refusal must not hinge on a read failure.
pub async fn blocking_location(work_dir: &Path) -> Option<&'static str> {
    for location in TOOL_LOCATIONS {
        let path: PathBuf = work_dir.join(location);
        let meta = match tokio::fs::metadata(&path).await {
            Ok(meta) => meta,
            Err(err) if is_absent(&err) => continue,
            Err(_) => return Some(location),
        };
        let populated = if meta.is_dir() {
            match tokio::fs::read_dir(&path).await {
                Ok(mut entries) => entries.next_entry().await.map_or(true, |e| e.is_some()),
                Err(_) => true,
            }
        } else {
            meta.len() > 0
        };
        if populated {
            return Some(location);
        }
    }
    None
}

/// The launch error message for a refused start.
pub fn refusal_message(location: &str) -> String {
    format!(
        "This Project has custom tools in {location}, which run programs at startup and cannot be \
         switched off. Trust the Project to use its tools."
    )
}

#[cfg(test)]
#[path = "project_tools.test.rs"]
mod tests;
