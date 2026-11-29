// Keeps Refract's file out of `git status` through `<common-dir>/info/exclude`, which every
// linked worktree shares. It only ever appends one line; no other line is touched.

use std::path::{Path, PathBuf};

use tokio::io::AsyncWriteExt;

use crate::git::git::git_raw;

const LINE: &str = ".omp/mcp.json";

/// Adds the exclude line once. `Err` carries a notice that holds no file content.
pub async fn ensure(worktree: &Path) -> Result<(), String> {
    let failed = || "Could not add .omp/mcp.json to the repository's exclude file".to_string();
    let file = exclude_file(worktree).await.ok_or_else(failed)?;
    let existing = match tokio::fs::read_to_string(&file).await {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(_) => return Err(failed()),
    };
    if existing.lines().any(is_our_line) {
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(|_| failed())?;
    }
    let mut handle = tokio::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file)
        .await
        .map_err(|_| failed())?;
    let lead = if existing.is_empty() || existing.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    handle
        .write_all(format!("{lead}{LINE}\n").as_bytes())
        .await
        .map_err(|_| failed())?;
    handle.flush().await.map_err(|_| failed())
}

fn is_our_line(line: &str) -> bool {
    let line = line.trim();
    line == LINE || line == format!("/{LINE}")
}

async fn exclude_file(worktree: &Path) -> Option<PathBuf> {
    let result = git_raw(worktree, &["rev-parse", "--git-common-dir"], None).await;
    let dir = result.stdout.trim();
    if result.code != 0 || dir.is_empty() {
        return None;
    }
    // Relative to the worktree for a main checkout, absolute for a linked one; `join` handles both.
    Some(worktree.join(dir).join("info").join("exclude"))
}

#[cfg(test)]
#[path = "exclude.test.rs"]
mod tests;
