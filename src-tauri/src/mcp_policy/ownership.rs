// Who owns `<worktree>/.omp/mcp.json`: the repository, the user, or Refract. Refract writes only
// where it either owns the file or there is none, and proves ownership by a hash it recorded
// outside the worktree.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

use sha2::{Digest, Sha256};
use tokio::io::AsyncReadExt;

use crate::git::git::git_raw;

pub const REPOSITORY_OWNS: &str = "This repository owns .omp/mcp.json";
pub const SESSION_OWNS: &str = "This Session already has its own .omp/mcp.json";

const RECORD_FILE: &str = "mcp-policy.hash";
const GIT_TIMEOUT: Duration = Duration::from_secs(10);
/// A policy file is a few kilobytes; a larger one is not Refract's.
const MAX_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ownership {
    /// No file there.
    Absent,
    /// An untracked file whose hash is the one Refract recorded.
    Ours,
    /// `git ls-files` lists it.
    Repository,
    /// Untracked and not what Refract wrote, or not a plain file at all.
    Session,
}

/// Where the worktree file is and where its hash record lives.
#[derive(Debug, Clone)]
pub struct Target {
    pub worktree: PathBuf,
    pub record_dir: PathBuf,
}

impl Target {
    /// `<data_dir>/sessions/<session_id>` holds the record; `None` for an id that is not a plain id.
    pub fn for_session(worktree: &Path, data_dir: &Path, session_id: &str) -> Option<Self> {
        let record_dir =
            crate::session::subagents_synthesis_cache::session_cache_dir(data_dir, session_id)?;
        Some(Self {
            worktree: worktree.to_path_buf(),
            record_dir,
        })
    }

    pub fn policy_file(&self) -> PathBuf {
        self.worktree.join(super::POLICY_FILE)
    }

    fn record_file(&self) -> PathBuf {
        self.record_dir.join(RECORD_FILE)
    }
}

pub fn hash_bytes(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// `Ok(None)` for a missing file; `Err(())` for a link, special file, oversized file or I/O error.
pub async fn read_plain_file(path: &Path) -> Result<Option<Vec<u8>>, ()> {
    match tokio::fs::symlink_metadata(path).await {
        Ok(meta) if meta.file_type().is_file() => {}
        Ok(_) => return Err(()),
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    }
    let file = tokio::fs::File::open(path).await.map_err(|_| ())?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| ())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(());
    }
    Ok(Some(bytes))
}

/// A link as `.omp` would send the write somewhere the worktree does not own.
async fn omp_dir_is_link(worktree: &Path) -> bool {
    tokio::fs::symlink_metadata(worktree.join(".omp"))
        .await
        .is_ok_and(|meta| meta.file_type().is_symlink())
}

/// The file's state on disk alone, with no git: `Absent`, `Ours` or `Session`.
pub async fn disk_ownership(target: &Target) -> Ownership {
    if omp_dir_is_link(&target.worktree).await {
        return Ownership::Session;
    }
    let bytes = match read_plain_file(&target.policy_file()).await {
        Ok(None) => return Ownership::Absent,
        Ok(Some(bytes)) => bytes,
        Err(()) => return Ownership::Session,
    };
    match read_record(target).await {
        Some(recorded) if recorded == hash_bytes(&bytes) => Ownership::Ours,
        _ => Ownership::Session,
    }
}

/// Whether `git ls-files` lists the worktree file. `Err` when git cannot answer (a timeout
/// included), so the caller writes nothing.
pub async fn repository_owns(worktree: &Path) -> Result<bool, String> {
    // No `--error-unmatch`: its "not tracked" exit 1 is the same code a timeout reports.
    let listed = git_raw(
        worktree,
        &["ls-files", "--", super::POLICY_FILE],
        Some(GIT_TIMEOUT),
    )
    .await;
    if listed.code != 0 {
        return Err("git could not say whether the repository owns .omp/mcp.json".into());
    }
    Ok(!listed.stdout.trim().is_empty())
}

/// `Err` when git cannot answer, so the caller writes nothing.
pub async fn check(target: &Target) -> Result<Ownership, String> {
    if repository_owns(&target.worktree).await? {
        return Ok(Ownership::Repository);
    }
    Ok(disk_ownership(target).await)
}

async fn read_record(target: &Target) -> Option<String> {
    let bytes = read_plain_file(&target.record_file()).await.ok()??;
    // `write_json_file` stores the hash as a JSON string.
    Some(
        String::from_utf8_lossy(&bytes)
            .trim()
            .trim_matches('"')
            .to_string(),
    )
}

/// Hashes the file as it is on disk now, so the record matches what a later read sees.
pub async fn record_written(target: &Target) -> std::io::Result<()> {
    let bytes = tokio::fs::read(target.policy_file()).await?;
    crate::store::atomic_json::write_json_file(&target.record_file(), &hash_bytes(&bytes)).await
}

/// Drops the record; a missing one is already forgotten.
pub async fn forget_record(target: &Target) {
    let _ = tokio::fs::remove_file(target.record_file()).await;
}

#[cfg(test)]
#[path = "ownership.test.rs"]
mod tests;
