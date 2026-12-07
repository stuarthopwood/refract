// Runs a Session cleanup (#476, FR-271 to FR-275). Every id is checked again against the plan
// rules at run time, so a stale preview or a Session that changed since can never be acted on. It
// archives through `archive_core` and deletes through `delete_core`, never forced.

use std::collections::HashSet;
use std::future::Future;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::eligibility::SkipReason;
use super::plan::{plan_with, CleanupPlan, CleanupSkippedRow, LiveProbe, PlanProbe, SkipAction};
use super::scheduler::RunGuard;
use crate::ipc::sessions_lifecycle::archive_core::archive_core;
use crate::ipc::sessions_lifecycle::delete_core::delete_core;
use crate::ipc::sessions_lifecycle::delete_in_flight::{is_deleting, take_failure};
use crate::ipc::sessions_lifecycle::delete_pending::CONFIRM_REQUIRED;
use crate::ipc::{now_iso8601, AppState, IpcError};
use crate::store::registry::{Session, ARCHIVED_BY_CLEANUP};
use crate::store::settings::SessionCleanup;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Trigger {
    Schedule,
    Manual,
}

/// The Sessions a run is asked to act on. They are requests, never orders: each is re-checked.
#[derive(Debug, Clone, Default)]
pub struct CleanupIds {
    pub archive: Vec<String>,
    pub delete: Vec<String>,
}

impl From<&CleanupPlan> for CleanupIds {
    fn from(plan: &CleanupPlan) -> Self {
        Self {
            archive: plan.archive.iter().map(|r| r.session_id.clone()).collect(),
            delete: plan.delete.iter().map(|r| r.session_id.clone()).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupFailedRow {
    pub session_id: String,
    pub title: String,
    pub message: String,
}

/// The `CleanupSummary` of `contracts/ipc.md` and `src/shared/model.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupSummary {
    pub finished_at: String,
    pub trigger: Trigger,
    pub archived: u32,
    pub deleted: u32,
    /// `None` when no deleted Session's folder could be measured.
    pub freed_bytes: Option<u64>,
    /// Delete-eligible Sessions a scheduled run left for the user to list first (FR-274).
    pub ready_to_delete: u32,
    pub skipped: Vec<CleanupSkippedRow>,
    pub failed: Vec<CleanupFailedRow>,
}

impl CleanupSummary {
    fn empty(trigger: Trigger, finished_at: String) -> Self {
        Self {
            finished_at,
            trigger,
            archived: 0,
            deleted: 0,
            freed_bytes: None,
            ready_to_delete: 0,
            skipped: Vec::new(),
            failed: Vec::new(),
        }
    }

    /// Whether the run changed or failed something, which is what "Last cleanup" keeps.
    pub fn did_something(&self) -> bool {
        self.archived > 0 || self.deleted > 0 || !self.failed.is_empty()
    }
}

/// What a run does to the world, on top of what the plan reads, so tests need no git or agents.
pub(crate) trait CleanupOps: PlanProbe {
    fn archive(&self, id: &str) -> impl Future<Output = Result<(), IpcError>> + Send;
    /// Resolves once the removal has finished, not when it starts.
    fn delete(&self, session: &Session) -> impl Future<Output = Result<(), IpcError>> + Send;
    /// Bytes under the Session's worktree, `None` when it cannot be read.
    fn folder_size(&self, session: &Session) -> impl Future<Output = Option<u64>> + Send;
}

/// The wire has no "no longer eligible" code, so an id the plan no longer lists reads as the
/// reason the plan gave for it, else `failed`.
fn not_eligible(
    plan: &CleanupPlan,
    sessions: &[Session],
    id: &str,
    action: SkipAction,
) -> CleanupSkippedRow {
    let reason = plan
        .skipped
        .iter()
        .find(|row| row.session_id == id && row.action == action)
        .map_or(SkipReason::Failed, |row| row.reason);
    CleanupSkippedRow {
        session_id: id.to_string(),
        title: title_of(sessions, id),
        action,
        reason,
    }
}

fn title_of(sessions: &[Session], id: &str) -> String {
    sessions
        .iter()
        .find(|s| s.id == id)
        .map(|s| s.name.clone())
        .unwrap_or_default()
}

/// A stored message is only ever shown in a row of the summary, so a runaway git error is cut.
const MAX_ERROR_CHARS: usize = 300;

fn trim_message(message: String) -> String {
    if message.chars().count() <= MAX_ERROR_CHARS {
        return message;
    }
    let mut cut: String = message.chars().take(MAX_ERROR_CHARS).collect();
    cut.push_str("...");
    cut
}

/// A program holding the worktree, a removal already running, or work that appeared after the
/// blocker check (a delete with no shown counts refuses then) is a normal skip; anything else is
/// a failure the user should read. Neither is retried in the same run.
fn record_error(
    summary: &mut CleanupSummary,
    sessions: &[Session],
    id: &str,
    action: SkipAction,
    err: IpcError,
) {
    let reason = match err.code {
        "worktree-held" => Some(SkipReason::Holder),
        // Work landed between the blocker check and the delete; the Session stays archived.
        CONFIRM_REQUIRED => Some(SkipReason::Uncommitted),
        "already-deleting" => Some(SkipReason::Deleting),
        _ => None,
    };
    let title = title_of(sessions, id);
    match reason {
        Some(reason) => summary.skipped.push(CleanupSkippedRow {
            session_id: id.to_string(),
            title,
            action,
            reason,
        }),
        None => summary.failed.push(CleanupFailedRow {
            session_id: id.to_string(),
            title,
            message: trim_message(err.message),
        }),
    }
}

fn first_seen(ids: &[String]) -> Vec<&String> {
    let mut seen = HashSet::new();
    ids.iter().filter(|id| seen.insert(id.as_str())).collect()
}

pub(crate) async fn run_with<O: CleanupOps>(
    ops: &O,
    sessions: &[Session],
    settings: SessionCleanup,
    ids: &CleanupIds,
    trigger: Trigger,
    now_ms: i64,
    now_iso: String,
) -> CleanupSummary {
    let plan = plan_with(ops, sessions, settings, now_ms, now_iso.clone()).await;
    let mut summary = CleanupSummary::empty(trigger, now_iso);

    for id in first_seen(&ids.archive) {
        if !plan.archive.iter().any(|row| &row.session_id == id) {
            summary
                .skipped
                .push(not_eligible(&plan, sessions, id, SkipAction::Archive));
            continue;
        }
        match ops.archive(id).await {
            Ok(()) => summary.archived += 1,
            Err(err) => record_error(&mut summary, sessions, id, SkipAction::Archive, err),
        }
    }

    // A scheduled run deletes only after the user has listed these Sessions once (FR-274).
    let may_delete = trigger == Trigger::Manual || settings.delete_listed;
    for id in first_seen(&ids.delete) {
        let Some(session) = sessions
            .iter()
            .find(|s| &s.id == id)
            .filter(|_| plan.delete.iter().any(|row| &row.session_id == id))
        else {
            summary
                .skipped
                .push(not_eligible(&plan, sessions, id, SkipAction::Delete));
            continue;
        };
        if !may_delete {
            summary.ready_to_delete += 1;
            continue;
        }
        // The plan ran before earlier deletes in this run, which can take minutes; work done or a
        // program started since must still stop this one.
        if let Some(reason) = ops.delete_blocker(session).await {
            summary.skipped.push(CleanupSkippedRow {
                session_id: id.clone(),
                title: session.name.clone(),
                action: SkipAction::Delete,
                reason,
            });
            continue;
        }
        let size = ops.folder_size(session).await;
        match ops.delete(session).await {
            Ok(()) => {
                summary.deleted += 1;
                if let Some(size) = size {
                    summary.freed_bytes = Some(summary.freed_bytes.unwrap_or(0) + size);
                }
            }
            Err(err) => record_error(&mut summary, sessions, id, SkipAction::Delete, err),
        }
    }
    if !may_delete {
        // Ready Sessions past `DELETE_CAP` are as ready as the ones named in `ids`.
        summary.ready_to_delete += plan.delete_capped;
    }
    summary
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// How often the delete path is asked whether the background removal ended.
const REMOVAL_POLL: Duration = Duration::from_millis(100);
/// A removal that outlasts this is reported as failed so a stuck one cannot hold the cleanup
/// single-flight flag for good; it keeps running in the background. Tests get a far longer budget
/// than production, as for `CHECK_BOUND` in `git/worktree_delete_check.rs`, for a loaded machine.
const REMOVAL_BOUND: Duration = Duration::from_secs(if cfg!(test) { 600 } else { 300 });

/// `true` once the background removal of `id` has ended, `false` when `bound` ran out first.
async fn wait_until_removed(id: &str, bound: Duration) -> bool {
    tokio::time::timeout(bound, async {
        while is_deleting(id) {
            tokio::time::sleep(REMOVAL_POLL).await;
        }
    })
    .await
    .is_ok()
}

impl CleanupOps for LiveProbe<'_> {
    async fn archive(&self, id: &str) -> Result<(), IpcError> {
        archive_core(self.state, id, Some(ARCHIVED_BY_CLEANUP)).await
    }

    async fn delete(&self, session: &Session) -> Result<(), IpcError> {
        delete_core(self.state, &session.id, None).await?;
        // `delete_core` hands the removal to a background task; the registry entry going away is
        // the success signal, and the task has already raised the failure event otherwise.
        if !wait_until_removed(&session.id, REMOVAL_BOUND).await {
            return Err(IpcError::new(
                "git-failed",
                "Deleting this Session is taking too long. It keeps going in the background.",
            ));
        }
        let still_listed = self
            .state
            .registry
            .lock()
            .await
            .get_session(&session.id)
            .is_some();
        if still_listed {
            return Err(take_failure(&session.id).unwrap_or_else(|| {
                IpcError::new("git-failed", "Deleting this Session did not finish.")
            }));
        }
        Ok(())
    }

    async fn folder_size(&self, session: &Session) -> Option<u64> {
        let path = std::path::PathBuf::from(session.worktree_path.as_deref()?);
        tokio::task::spawn_blocking(move || {
            // The tree walk reports a missing folder as zero, which would claim a measurement.
            std::fs::read_dir(&path).ok()?;
            Some(crate::ipc::conversations_size::tree_size_bytes(&path))
        })
        .await
        .ok()
        .flatten()
    }
}

/// The run entry point for the scheduler and `sessions.cleanupRun`. The guard proves the caller
/// won the single-flight race. Stores the summary when the run did something and posts it.
pub async fn run_cleanup(
    state: &AppState,
    _guard: &RunGuard,
    ids: CleanupIds,
    trigger: Trigger,
) -> CleanupSummary {
    let settings = state.settings.lock().await.get().session_cleanup;
    let registry = state.registry.lock().await.snapshot();
    let probe = LiveProbe::new(state, &registry);
    let summary = run_with(
        &probe,
        &registry.sessions,
        settings,
        &ids,
        trigger,
        now_ms(),
        now_iso8601(),
    )
    .await;
    if summary.archived > 0 || summary.deleted > 0 {
        state.session_manager.notify_list_changed();
    }
    if summary.did_something() || summary.ready_to_delete > 0 {
        publish(state, &summary).await;
    }
    summary
}

async fn publish(state: &AppState, summary: &CleanupSummary) {
    let Ok(value) = serde_json::to_value(summary) else {
        return;
    };
    if summary.did_something() {
        if let Err(err) = state
            .settings
            .lock()
            .await
            .set_session_cleanup_last(value.clone())
            .await
        {
            log::warn!("session cleanup: could not store the last run: {err}");
        }
    }
    state.session_manager.emit_session_cleanup_summary(&value);
}

#[cfg(test)]
#[path = "run.test.rs"]
mod tests;
