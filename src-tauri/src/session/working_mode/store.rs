// Per-Session working modes persisted in `<data_dir>/working-modes.json`, keyed by Session id.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::store::atomic_json::{read_json_file, write_json_file};

use super::WorkingMode;

type Modes = BTreeMap<String, WorkingMode>;

static STORE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(not(test))]
fn file() -> PathBuf {
    crate::data_dir().join("working-modes.json")
}

#[cfg(test)]
fn file() -> PathBuf {
    SCRATCH_FILE.with(|slot| {
        slot.borrow_mut()
            .get_or_insert_with(|| crate::test_scratch::path("working-modes.json"))
            .clone()
    })
}

// A test must never read or write the real data folder, not even one that only resolves a Session's
// tree, so a thread that names no folder gets its own temporary one. The file is per thread, which
// is where a `#[tokio::test]` runs its futures; a test must stay on the current-thread runtime
// (never `flavor = "multi_thread"` or `tokio::spawn` onto another thread), or its Sessions are
// looked up in another thread's file.
#[cfg(test)]
thread_local! {
    static SCRATCH_FILE: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(super) fn use_scratch_dir(dir: PathBuf) {
    SCRATCH_FILE.with(|slot| *slot.borrow_mut() = Some(dir.join("working-modes.json")));
}

pub(super) async fn load(session_id: &str) -> Option<WorkingMode> {
    load_from(&file(), session_id).await
}

/// Every stored mode, for a caller that reads many Sessions at once.
pub(super) async fn load_all() -> BTreeMap<String, WorkingMode> {
    let _guard = STORE_LOCK.lock().await;
    read_json_file(&file(), Modes::new)
        .await
        .unwrap_or_default()
}

/// Away is never written, so a restart or crash always drops back to Interactive.
pub(super) async fn save(session_id: &str, mode: WorkingMode) {
    save_to(&file(), session_id, mode).await;
}

/// The path is a parameter so a test reads and writes a scratch file, not the real data dir.
async fn load_from(path: &Path, session_id: &str) -> Option<WorkingMode> {
    let _guard = STORE_LOCK.lock().await;
    let modes: Modes = read_json_file(path, Modes::new).await.unwrap_or_default();
    modes.get(session_id).copied()
}

async fn save_to(path: &Path, session_id: &str, mode: WorkingMode) {
    let _guard = STORE_LOCK.lock().await;
    let mut modes: Modes = read_json_file(path, Modes::new).await.unwrap_or_default();
    modes.insert(session_id.to_string(), mode.persistable());
    if let Err(err) = write_json_file(path, &modes).await {
        log::warn!("working_mode: could not persist: {err}");
    }
}

#[cfg(test)]
#[path = "store.test.rs"]
mod tests;
