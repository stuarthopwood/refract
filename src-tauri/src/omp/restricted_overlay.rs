// Per-Project restricted folders (#2525): omp's `tools.restrictedFolders` is a global setting with no
// path scoping, so Refract writes the launching Project's list into a `--config` overlay of its own.
// The file is keyed by the Project id, so two Projects launching together never share a list.

use std::io;
use std::path::{Path, PathBuf};

/// Each path is a JSON string, which YAML reads as a double-quoted scalar, so backslashes and
/// quotes in a Windows path need no extra escaping.
pub fn render(folders: &[String]) -> String {
    let mut out = String::from("tools:\n  restrictedFolders:\n");
    for folder in folders {
        let quoted = serde_json::to_string(folder).expect("a string is always JSON-serialisable");
        out.push_str(&format!("    - {quoted}\n"));
    }
    out
}

pub fn path(dir: &Path, repository_id: &str) -> PathBuf {
    dir.join(format!("restricted-folders-{repository_id}.yml"))
}

/// Writes the Project's overlay atomically, unchanged content left alone, and returns its path;
/// `None` when the Project restricts nothing, so no overlay is passed and omp keeps its own list.
pub async fn write(
    dir: &Path,
    repository_id: &str,
    folders: &[String],
) -> io::Result<Option<PathBuf>> {
    if folders.is_empty() {
        return Ok(None);
    }
    let file = path(dir, repository_id);
    super::token_guard::write_atomic_if_changed(&file, render(folders).as_bytes()).await?;
    Ok(Some(file))
}

#[cfg(test)]
#[path = "restricted_overlay.test.rs"]
mod tests;
