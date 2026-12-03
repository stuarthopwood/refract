// Per-Project restricted folders (#2525): omp's `tools.restrictedFolders` is a global setting with no
// path scoping, so Refract writes the launching Project's list into a `--config` overlay of its own.
// The file is keyed by the Project id, so two Projects launching together never share a list.

use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;
#[cfg(windows)]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

const READ_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_OUTPUT_BYTES: usize = 1_048_576;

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

/// The lower-layer entries first, then the Project's, each path once.
pub fn union(lower: &[String], project: &[String]) -> Vec<String> {
    let mut merged: Vec<String> = Vec::with_capacity(lower.len() + project.len());
    for folder in lower.iter().chain(project) {
        if !merged.contains(folder) {
            merged.push(folder.clone());
        }
    }
    merged
}

/// A missing or `null` value is an unset list; anything else that is not a list of strings is an
/// error, so a list omp would honour is never read as empty.
fn parse_effective(stdout: &str) -> Result<Vec<String>, String> {
    let parsed: serde_json::Value = serde_json::from_str(stdout)
        .map_err(|_| "omp returned its restricted folders in an unreadable form".to_string())?;
    match parsed.get("value") {
        None | Some(serde_json::Value::Null) => Ok(Vec::new()),
        Some(serde_json::Value::Array(items)) => items
            .iter()
            .map(|item| item.as_str().map(str::to_string))
            .collect::<Option<Vec<String>>>()
            .ok_or_else(|| "omp's restricted folders are not a list of paths".to_string()),
        Some(_) => Err("omp's restricted folders are not a list of paths".to_string()),
    }
}

/// What omp resolves for `tools.restrictedFolders` in `cwd` without this overlay: the global
/// `config.yml`, the Project's `.omp/` files and any `PI_CONFIG_FILES`, read by omp itself.
async fn read_effective(cwd: &Path) -> Result<Vec<String>, String> {
    let resolve = super::config::spawn::omp_resolver();
    let cwd = cwd.to_path_buf();
    let run = async move {
        let child = tokio::task::spawn_blocking(move || {
            let omp = resolve()?;
            let mut command = Command::new(omp);
            command
                .args(["config", "get", "tools.restrictedFolders", "--json"])
                .current_dir(&cwd)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true);
            #[cfg(windows)]
            command.creation_flags(CREATE_NO_WINDOW.0);
            command
                .spawn()
                .map_err(|err| format!("Could not start omp: {err}"))
        })
        .await
        .map_err(|err| format!("Could not start omp: {err}"))??;
        child
            .wait_with_output()
            .await
            .map_err(|err| format!("omp exited abnormally: {err}"))
    };
    let output = tokio::time::timeout(READ_TIMEOUT, run)
        .await
        .map_err(|_| "omp timed out reading its restricted folders".to_string())??;
    if !output.status.success() {
        return Err("omp could not read its restricted folders".to_string());
    }
    if output.stdout.len() > MAX_OUTPUT_BYTES {
        return Err("omp returned too much output for its restricted folders".to_string());
    }
    parse_effective(&String::from_utf8_lossy(&output.stdout))
}

/// Writes `folders` as the overlay and returns its path, unchanged content left alone.
async fn write_list(dir: &Path, repository_id: &str, folders: &[String]) -> io::Result<PathBuf> {
    let file = path(dir, repository_id);
    super::token_guard::write_atomic_if_changed(&file, render(folders).as_bytes()).await?;
    Ok(file)
}

/// Writes the Project's overlay and returns its path; `None` when the Project restricts nothing,
/// so no overlay is passed and omp keeps its own list. A `--config` overlay replaces an array
/// wholesale, so the file carries the union of what omp resolves in each of `cwds` (the Session's
/// worktree and the Project checkout, whose untracked `.omp/` files can differ) and the Project's
/// list; an unreadable lower layer is an `Err`, never a narrower list.
pub async fn write(
    dir: &Path,
    repository_id: &str,
    folders: &[String],
    cwds: &[&Path],
) -> Result<Option<PathBuf>, String> {
    if folders.is_empty() {
        return Ok(None);
    }
    let mut merged = Vec::new();
    for cwd in cwds {
        merged = union(&merged, &read_effective(cwd).await?);
    }
    write_list(dir, repository_id, &union(&merged, folders))
        .await
        .map(Some)
        .map_err(|err| err.to_string())
}

/// Drops a Project's overlay once its list is cleared; a missing file is fine.
pub async fn remove(dir: &Path, repository_id: &str) {
    let _ = tokio::fs::remove_file(path(dir, repository_id)).await;
}

#[cfg(test)]
#[path = "restricted_overlay.test.rs"]
mod tests;
