// Keeps Refract's file out of `git status` through `<common-dir>/info/exclude`, which every
// linked worktree shares. It only ever appends one line; no other line is touched.

use std::path::{Path, PathBuf};
use std::time::Duration;

use tokio::io::AsyncWriteExt;

use crate::git::git::git_raw;

/// The `*` also covers the temp file an atomic write leaves beside `.omp/mcp.json`.
const PATTERN: &str = ".omp/mcp.json*";
const GIT_TIMEOUT: Duration = Duration::from_secs(10);

/// Two Sessions can start at once and both append; one at a time keeps the line single.
static ENSURE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Adds the exclude line once, then proves git ignores the file. `Err` carries a notice that
/// holds no file content.
pub async fn ensure(worktree: &Path) -> Result<(), String> {
    let failed = || "Could not add .omp/mcp.json to the repository's exclude file".to_string();
    let _guard = ENSURE_LOCK.lock().await;
    let file = exclude_file(worktree).await.ok_or_else(failed)?;
    // A linked exclude file would send the append somewhere the repository does not own.
    match tokio::fs::symlink_metadata(&file).await {
        Ok(meta) if !meta.file_type().is_file() => return Err(failed()),
        Ok(_) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(failed()),
    }
    let existing = match tokio::fs::read_to_string(&file).await {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(_) => return Err(failed()),
    };
    if !existing.lines().any(is_our_line) {
        append(&file, &existing).await.map_err(|_| failed())?;
    }
    // A later negation line, or an unreadable exclude file, would leave the file in `git status`.
    let ignored = git_raw(
        worktree,
        &["check-ignore", "-q", "--", super::POLICY_FILE],
        Some(GIT_TIMEOUT),
    )
    .await;
    if ignored.code == 0 {
        Ok(())
    } else {
        Err(failed())
    }
}

async fn append(file: &Path, existing: &str) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let mut handle = tokio::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)
        .await?;
    let lead = if existing.is_empty() || existing.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    handle
        .write_all(format!("{lead}{PATTERN}\n").as_bytes())
        .await?;
    handle.flush().await
}

/// The wider pattern only: an exact `.omp/mcp.json` line leaves the temp file visible.
fn is_our_line(line: &str) -> bool {
    let line = line.trim();
    line == PATTERN || line.strip_prefix('/') == Some(PATTERN)
}

/// `<common-dir>/info/exclude`, only when the common dir contains this worktree's own git dir.
async fn exclude_file(worktree: &Path) -> Option<PathBuf> {
    let result = git_raw(
        worktree,
        &["rev-parse", "--git-dir", "--git-common-dir"],
        Some(GIT_TIMEOUT),
    )
    .await;
    if result.code != 0 {
        return None;
    }
    let mut lines = result.stdout.lines().map(str::trim);
    let (git_dir, common_dir) = (lines.next()?, lines.next()?);
    if git_dir.is_empty() || common_dir.is_empty() {
        return None;
    }
    // Relative to the worktree for a main checkout, absolute for a linked one; `join` handles both.
    let git_dir = tokio::fs::canonicalize(worktree.join(git_dir)).await.ok()?;
    let common_dir = tokio::fs::canonicalize(worktree.join(common_dir))
        .await
        .ok()?;
    git_dir
        .starts_with(&common_dir)
        .then(|| common_dir.join("info").join("exclude"))
}

#[cfg(test)]
#[path = "exclude.test.rs"]
mod tests;
