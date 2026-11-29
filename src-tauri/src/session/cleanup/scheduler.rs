// Starts Session cleanup runs (#476, FR-271, FR-275): about a minute after startup, then every six
// hours, only while Refract is open. One process-wide flag is shared with the IPC so a manual run
// and a scheduled one can never overlap.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use super::plan::build_plan;
use super::run::{now_ms, run_cleanup, CleanupIds, Trigger};
use crate::ipc::sessions_agent::any_resuming;
use crate::ipc::sessions_lifecycle::delete_in_flight::any_in_flight;
use crate::ipc::AppState;

/// Lets startup settle (registry load, first paint, agents resuming) before any `gh` lookup runs.
const FIRST_RUN_DELAY: Duration = Duration::from_secs(60);
const PERIOD: Duration = Duration::from_secs(6 * 60 * 60);

static RUNNING: AtomicBool = AtomicBool::new(false);

/// Proof that the holder owns the one cleanup run; dropping it lets the next run start.
#[derive(Debug)]
pub struct RunGuard(());

impl Drop for RunGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

/// `None` for the loser of the race, which the IPC reports as `cleanup-running`.
pub fn try_begin() -> Option<RunGuard> {
    RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .ok()
        .map(|_| RunGuard(()))
}

pub fn is_running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

/// Tests that start a run or a preview hold this, since `RUNNING` is process-wide.
#[cfg(test)]
pub(crate) static TEST_SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// A scheduled run leaves the registry alone while a Session is being removed or resumed, so it
/// never races those flows for a worktree.
fn activity_blocks_run() -> bool {
    any_in_flight() || any_resuming()
}

fn tick_gate() -> Option<RunGuard> {
    if activity_blocks_run() {
        return None;
    }
    try_begin()
}

/// Waits `first`, then calls `tick` every `period` until `quitting` reads true.
pub(crate) async fn run_schedule<F: Future<Output = ()>>(
    first: Duration,
    period: Duration,
    quitting: impl Fn() -> bool,
    mut tick: impl FnMut() -> F,
) {
    tokio::time::sleep(first).await;
    loop {
        if quitting() {
            return;
        }
        tick().await;
        tokio::time::sleep(period).await;
    }
}

async fn scheduled_run(state: &AppState) {
    let Some(guard) = tick_gate() else { return };
    let settings = state.settings.lock().await.get().session_cleanup;
    if settings.archive_after_days.is_none() && settings.delete_after_days.is_none() {
        return;
    }
    // The run re-checks every id, so this plan only names what to ask it about.
    let plan = build_plan(state, settings, now_ms()).await;
    let ids = CleanupIds::from(&plan);
    if ids.archive.is_empty() && ids.delete.is_empty() {
        return;
    }
    run_cleanup(state, &guard, ids, Trigger::Schedule).await;
}

/// Spawns the scheduler for the app's lifetime.
pub fn spawn(state: AppState) {
    tauri::async_runtime::spawn(run_schedule(
        FIRST_RUN_DELAY,
        PERIOD,
        crate::updates::is_quitting,
        move || {
            let state = state.clone();
            async move { scheduled_run(&state).await }
        },
    ));
}

#[cfg(test)]
#[path = "scheduler.test.rs"]
mod tests;
