// The launch scan: the scheduler only walks Sessions whose file is in memory, and a Session nobody
// opened since launch has none. This loads each such Session's file once, before the first pass, so
// a run that fell due while the app was closed is found (and marked Missed) instead of forgotten.
// A file with no pending scheduled step is let go again, so 200 idle Sessions do not stay in memory.

use super::alarms::AlarmSink;
use super::model::{ChecklistFile, ItemStatus};
use super::store::ChecklistStore;

/// Whether the file has a step that still waits for a scheduled run.
fn has_pending_run(file: &ChecklistFile) -> bool {
    file.active.as_ref().is_some_and(|list| {
        list.items
            .iter()
            .any(|i| i.auto_run.is_some() && i.status != ItemStatus::Complete)
    })
}

/// Loads the files that carry a pending scheduled run, one Session at a time. A Session the sink
/// calls gone (archived or being deleted), and a file that cannot be read (corrupt or written by a
/// newer build), are skipped without stopping the scan. Returns how many Sessions were kept.
pub async fn scan(store: &ChecklistStore, sink: &impl AlarmSink, ids: Vec<String>) -> usize {
    let mut kept = 0;
    for id in ids {
        let Some(live) = sink.live(&id).await else {
            continue;
        };
        match store.probe(&live, has_pending_run).await {
            Ok(true) => kept += 1,
            Ok(false) => {}
            Err(err) => log::warn!("checklist: launch scan skipped {id}: {err:?}"),
        }
    }
    kept
}

#[cfg(test)]
#[path = "launch_scan.test.rs"]
mod tests;
