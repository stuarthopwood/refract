// The one home for every scratch file the shipped app makes: `<temp>/refract-scratch/`.
// Keeping it in the system temp folder lets the OS and disk cleaners reclaim what a crash leaves.
use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

mod legacy_sweep;
mod sweep;
pub use legacy_sweep::sweep_legacy_temp;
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
    create_root(root).await?;
    let path = root.join(format_name(std::process::id(), label, &Uuid::new_v4()));
    tokio::fs::create_dir(&path).await?;
    Ok(path)
}

/// Private to the owner on Unix. A pre-placed link or junction is refused: the folders made under
/// it, and the delete of them, would land wherever it points.
async fn create_root(root: &Path) -> io::Result<()> {
    let mut builder = tokio::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    builder.mode(0o700);
    builder.create(root).await?;
    if !is_real_dir(&tokio::fs::symlink_metadata(root).await?) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "the scratch root is a link, not a folder",
        ));
    }
    Ok(())
}

/// `meta` must come from `symlink_metadata`, so a link is seen as the link, never as its target.
pub(crate) fn is_real_dir(meta: &fs::Metadata) -> bool {
    meta.is_dir() && !is_reparse_point(meta)
}

#[cfg(windows)]
pub(crate) fn is_reparse_point(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
pub(crate) fn is_reparse_point(meta: &fs::Metadata) -> bool {
    meta.file_type().is_symlink()
}

/// A removal failure is logged, never raised: it runs from `Drop`, where it cannot fail the owner.
fn remove_tree(path: &Path) {
    match std::fs::remove_dir_all(path) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => log::warn!("scratch: could not remove {}: {err}", path.display()),
    }
}

/// The folders handed out for the life of the process, and whether quit has closed the door.
#[derive(Default)]
pub(crate) struct ProcessDirs {
    dirs: BTreeMap<String, PathBuf>,
    closed: bool,
}

impl ProcessDirs {
    pub(crate) const fn new() -> Self {
        Self {
            dirs: BTreeMap::new(),
            closed: false,
        }
    }

    /// Closing and taking the folders happen together, so nothing can create a folder the quit
    /// then misses. The caller removes the returned paths, off the lock.
    fn close(&mut self) -> Vec<PathBuf> {
        self.closed = true;
        std::mem::take(&mut self.dirs).into_values().collect()
    }
}

/// Closes without waiting: `None` when something holds the lock.
fn try_close(lock: &AsyncMutex<ProcessDirs>) -> Option<Vec<PathBuf>> {
    lock.try_lock().ok().map(|mut dirs| dirs.close())
}

static PROCESS_DIRS: AsyncMutex<ProcessDirs> = AsyncMutex::const_new(ProcessDirs::new());

/// One folder per label for the life of the process. It is recreated when something removed it.
/// Fails once the app is quitting: a folder made after the quit sweep would never be removed.
pub async fn process_dir(label: &str) -> io::Result<PathBuf> {
    let mut dirs = PROCESS_DIRS.lock().await;
    process_dir_in(&root(), &mut dirs, label).await
}

pub(crate) async fn process_dir_in(
    root: &Path,
    dirs: &mut ProcessDirs,
    label: &str,
) -> io::Result<PathBuf> {
    if dirs.closed {
        return Err(io::Error::other("the app is quitting"));
    }
    if let Some(path) = dirs.dirs.get(label) {
        if tokio::fs::try_exists(path).await.unwrap_or(false) {
            return Ok(path.clone());
        }
    }
    let path = make_folder(root, label).await?;
    dirs.dirs.insert(label.to_string(), path.clone());
    Ok(path)
}

/// Runs on a normal quit: a static's `Drop` never runs at `process::exit`. Only the lock wait is
/// async; the removal runs on the blocking pool, so a caller's timeout can fire during a slow disk.
pub async fn remove_process_dirs() {
    let paths = PROCESS_DIRS.lock().await.close();
    if let Err(err) = tokio::task::spawn_blocking(move || remove_all(&paths)).await {
        log::warn!("scratch: the removal task failed: {err}");
    }
}

/// For when `remove_process_dirs` ran out of time. Closes the door if the lock is free now and
/// starts the removal without waiting for it; a held lock is logged, since the quit cannot wait.
pub fn close_after_timeout() {
    match try_close(&PROCESS_DIRS) {
        Some(paths) => {
            tokio::task::spawn_blocking(move || remove_all(&paths));
        }
        None => log::warn!("scratch: the process folders are still locked, so they stay open"),
    }
}

/// Each path is a child `make_folder` made.
fn remove_all(paths: &[PathBuf]) {
    for path in paths {
        remove_tree(path);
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
