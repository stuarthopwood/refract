// The one home for every scratch file the shipped app makes: `<temp>/refract-scratch/`.
// Keeping it in the system temp folder lets the OS and disk cleaners reclaim what a crash leaves.
use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

mod sweep;
pub use sweep::{sweep_stale, SweepReport};

const ROOT_NAME: &str = "refract-scratch";
const UUID_LEN: usize = 36;

/// The scratch root. The only `temp_dir()` call in the app outside the gate's allowlist.
pub fn root() -> PathBuf {
    std::env::temp_dir().join(ROOT_NAME)
}

/// A folder under the root that is removed, whole, when the handle drops.
#[derive(Debug)]
pub struct ScratchDir(PathBuf);

impl ScratchDir {
    pub async fn create(label: &str) -> io::Result<ScratchDir> {
        Self::create_in(&root(), label).await
    }

    async fn create_in(root: &Path, label: &str) -> io::Result<ScratchDir> {
        let path = make_folder(root, label).await?;
        Ok(ScratchDir(path))
    }
}

impl std::ops::Deref for ScratchDir {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for ScratchDir {
    fn drop(&mut self) {
        remove_tree(&self.0);
    }
}

/// What a scratch folder name says about its owner.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ParsedName<'a> {
    pub pid: u32,
    pub label: &'a str,
}

fn valid_label(label: &str) -> bool {
    !label.is_empty()
        && label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn format_name(pid: u32, label: &str, id: &Uuid) -> String {
    format!("{pid}-{label}-{}", id.hyphenated())
}

/// `<pid>-<label>-<uuid>`. The uuid has a fixed length, so a label may itself hold hyphens.
pub(crate) fn parse_name(name: &str) -> Option<ParsedName<'_>> {
    let (pid, rest) = name.split_once('-')?;
    if pid.is_empty() || !pid.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let label_len = rest.len().checked_sub(UUID_LEN + 1)?;
    let (label, tail) = rest.split_at_checked(label_len)?;
    let id = tail.strip_prefix('-')?;
    Uuid::parse_str(id).ok()?;
    if !valid_label(label) {
        return None;
    }
    Some(ParsedName {
        pid: pid.parse().ok()?,
        label,
    })
}

async fn make_folder(root: &Path, label: &str) -> io::Result<PathBuf> {
    if !valid_label(label) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "a scratch label is lowercase ASCII letters, digits and hyphens",
        ));
    }
    tokio::fs::create_dir_all(root).await?;
    let path = root.join(format_name(std::process::id(), label, &Uuid::new_v4()));
    tokio::fs::create_dir(&path).await?;
    Ok(path)
}

/// A removal failure is logged, never raised: it runs from `Drop`, where it cannot fail the owner.
fn remove_tree(path: &Path) {
    match std::fs::remove_dir_all(path) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => log::warn!("scratch: could not remove {}: {err}", path.display()),
    }
}

pub(crate) type ProcessDirs = BTreeMap<String, PathBuf>;

static PROCESS_DIRS: AsyncMutex<ProcessDirs> = AsyncMutex::const_new(BTreeMap::new());

/// One folder per label for the life of the process. It is recreated when something removed it.
pub async fn process_dir(label: &str) -> io::Result<PathBuf> {
    let mut dirs = PROCESS_DIRS.lock().await;
    process_dir_in(&root(), &mut dirs, label).await
}

async fn process_dir_in(root: &Path, dirs: &mut ProcessDirs, label: &str) -> io::Result<PathBuf> {
    if let Some(path) = dirs.get(label) {
        if tokio::fs::try_exists(path).await.unwrap_or(false) {
            return Ok(path.clone());
        }
    }
    let path = make_folder(root, label).await?;
    dirs.insert(label.to_string(), path.clone());
    Ok(path)
}

/// Runs on a normal quit: a static's `Drop` never runs at `process::exit`.
pub async fn remove_process_dirs() {
    let mut dirs = PROCESS_DIRS.lock().await;
    for path in std::mem::take(&mut *dirs).into_values() {
        remove_tree(&path);
    }
}

/// Lets a test stall every caller of `process_dir`, as a stuck pre-spawn step would.
#[cfg(test)]
pub(crate) async fn hold_process_dirs() -> tokio::sync::MutexGuard<'static, ProcessDirs> {
    PROCESS_DIRS.lock().await
}

#[cfg(test)]
#[path = "scratch.test.rs"]
mod tests;
