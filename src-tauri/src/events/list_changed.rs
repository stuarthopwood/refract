// Test seam for `session:list-changed`: the sink has no app handle in a test, so each emit is
// counted per sink instead, keyed by the sink's own handle slot so parallel tests never mix.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

use tauri::AppHandle;

type Slot = Arc<Mutex<Option<AppHandle>>>;

static EMITTED: LazyLock<Mutex<HashMap<usize, usize>>> = LazyLock::new(Mutex::default);

pub(super) fn record(slot: &Slot) {
    *EMITTED
        .lock()
        .unwrap()
        .entry(Arc::as_ptr(slot) as usize)
        .or_default() += 1;
}

/// How many times the sink owning `slot` has emitted `session:list-changed`.
pub(crate) fn emitted_for_test(slot: &Slot) -> usize {
    EMITTED
        .lock()
        .unwrap()
        .get(&(Arc::as_ptr(slot) as usize))
        .copied()
        .unwrap_or(0)
}
