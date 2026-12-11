// Step runner and startup resume for a Session delete that is marked on its registry row (#657,
// FR-556, FR-558): worktree and branch, then Conversation files, then the row.

use std::collections::HashSet;
use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard};

use serde_json::{Map, Value};

use crate::git::git::GitErrorCode;
use crate::git::worktree_delete::remove_session_worktree;
use crate::git::worktree_delete_check::{delete_check_if_readable, zero_risk, DeleteCheck};
use crate::git::worktree_holders::check_named_holders;
use crate::ipc::project_session::project_binding;
use crate::ipc::{
    invalid_argument, map_git_error, map_registry_error, now_iso8601, AppState, IpcError,
};
use crate::store::registry::{DeletePending, DeleteResidue, Repository, Session};

use super::delete_in_flight;
use super::sessions_delete_support::{delete_session_logs, shares_session_dir};

/// The ids whose row carries a marker. Mirrors the registry so `is_deleting` can stay synchronous.
static MARKED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

fn marked() -> MutexGuard<'static, HashSet<String>> {
    MARKED.lock().unwrap_or_else(|err| err.into_inner())
}

pub fn is_marked(id: &str) -> bool {
    marked().contains(id)
}

pub fn marked_ids() -> Vec<String> {
    marked().iter().cloned().collect()
}

/// Records that `id`'s row now carries (or no longer carries) a marker.
pub(crate) fn set_marked(id: &str, on: bool) {
    if on {
        marked().insert(id.to_string());
    } else {
        marked().remove(id);
    }
}

/// Seeds the mirror from the registry as it loads, before the first frame, so `is_deleting` is
/// right for a marked row from the start rather than after the resume reaches it.
pub fn seed_marks(rows: &[Session]) {
    marked().extend(rows.iter().map(|s| s.id.clone()));
}

fn incomplete(message: &str) -> IpcError {
    IpcError::new("delete-incomplete", message)
}

/// The code for a delete refused because the worktree holds more than the developer was shown.
pub const CONFIRM_REQUIRED: &str = "confirm-required";

pub(super) fn confirm_required(message: impl Into<String>) -> IpcError {
    IpcError::new(CONFIRM_REQUIRED, message)
}

const MORE_THAN_CONFIRMED: &str =
    "This worktree now holds more than you confirmed losing. Check it again, then choose Delete.";

const NOTHING_SHOWN: &str =
    "Refract has not shown you what this worktree holds. Check it, then choose Delete.";

/// The counts the developer saw in the Delete dialog, sent as `confirmedCounts` on `sessions.delete`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConfirmedCounts {
    pub uncommitted: i64,
    pub unpushed: i64,
}

impl ConfirmedCounts {
    /// Absent is `None`; present but malformed is refused rather than read as zero.
    pub fn from_options(options: &Map<String, Value>) -> Result<Option<Self>, IpcError> {
        let Some(raw) = options.get("confirmedCounts") else {
            return Ok(None);
        };
        let count = |key: &str| raw.get(key).and_then(Value::as_u64).map(|n| n as i64);
        match (count("uncommittedFiles"), count("unpushedCommits")) {
            (Some(uncommitted), Some(unpushed)) => Ok(Some(Self {
                uncommitted,
                unpushed,
            })),
            _ => Err(invalid_argument(
                "confirmedCounts expects { uncommittedFiles, unpushedCommits } as whole numbers",
            )),
        }
    }
}

/// What the worktree holds now. A repository that cannot be read cannot answer, and the check
/// reports 0/0 for it, so a folder still on disk is never taken as having nothing to lose.
pub(super) async fn live_check(
    repository: &Repository,
    worktree: &Path,
    branch: &str,
) -> Result<DeleteCheck, IpcError> {
    let repo = Path::new(&repository.path);
    // One probe of the repository, inside the check, rather than one here and again in it.
    match delete_check_if_readable(repo, worktree, branch)
        .await
        .map_err(map_git_error)?
    {
        Some(check) => Ok(check),
        None if tokio::fs::try_exists(worktree).await.unwrap_or(true) => Err(confirm_required(
            "Refract cannot read this Project's repository, so it cannot tell what Delete would lose. Fix the Project's folder, then try again.",
        )),
        None => Ok(zero_risk()),
    }
}

/// The counts a marker holds. A stored marker's counts never rise from a fresh check; only counts
/// the developer was shown (`shown`) replace them, and the worktree must not exceed what they
/// confirmed. A first mark with nothing shown has nothing confirmed, so it only goes ahead when
/// the live counts are zero; anything to lose, or a check that could not answer, asks again.
fn settle_counts(
    previous: Option<&DeletePending>,
    shown: Option<ConfirmedCounts>,
    live: &DeleteCheck,
) -> Result<(i64, i64), IpcError> {
    let confirmed = match (shown, previous) {
        (Some(shown), _) => (shown.uncommitted, shown.unpushed),
        (None, Some(stored)) => (stored.confirmed_uncommitted, stored.confirmed_unpushed),
        (None, None) if live.uncommitted_files > 0 || live.unpushed_commits > 0 => {
            return Err(confirm_required(NOTHING_SHOWN));
        }
        (None, None) => (0, 0),
    };
    if live.uncommitted_files > confirmed.0 || live.unpushed_commits > confirmed.1 {
        return Err(confirm_required(MORE_THAN_CONFIRMED));
    }
    Ok(confirmed)
}

/// Marks the row before anything is touched, with the counts the developer is confirming; a
/// failed write refuses the delete and changes nothing (FR-555). Returns the marker it replaced,
/// which a retried row has.
pub(super) async fn mark(
    state: &AppState,
    session: &Session,
    repository: &Repository,
    shown: Option<ConfirmedCounts>,
) -> Result<Option<DeletePending>, IpcError> {
    let binding = project_binding(session)?;
    let first_unshown = shown.is_none() && session.delete_pending.is_none();
    let live = live_check(repository, Path::new(binding.worktree_path), binding.branch)
        .await
        .map_err(|err| {
            if first_unshown && err.code != CONFIRM_REQUIRED {
                confirm_required(NOTHING_SHOWN)
            } else {
                err
            }
        })?;
    let (uncommitted, unpushed) = settle_counts(session.delete_pending.as_ref(), shown, &live)?;
    let pending = DeletePending::new(now_iso8601(), uncommitted, unpushed);
    state
        .registry
        .lock()
        .await
        .mark_delete_pending(&session.id, pending)
        .await
        .map_err(map_registry_error)?;
    set_marked(&session.id, true);
    state.session_manager.notify_list_changed();
    Ok(session.delete_pending.clone())
}

/// Puts the row back as `mark` found it, for a delete refused after it was marked.
pub(super) async fn unmark(state: &AppState, id: &str, previous: Option<DeletePending>) {
    let had_marker = previous.is_some();
    let result = {
        let mut registry = state.registry.lock().await;
        match previous {
            Some(pending) => registry.mark_delete_pending(id, pending).await,
            None => registry.clear_delete_pending(id).await,
        }
    };
    match result {
        Ok(()) => set_marked(id, had_marker),
        Err(err) => log::warn!("sessions.delete: could not put the marker of {id} back: {err:?}"),
    }
    state.session_manager.notify_list_changed();
}

/// Writes `residue` on the row; a failed write is logged, and the residue stays on the row in memory.
async fn record(state: &AppState, id: &str, residue: Vec<DeleteResidue>) {
    let result = state
        .registry
        .lock()
        .await
        .record_delete_residue(id, residue)
        .await;
    if let Err(err) = result {
        log::error!("sessions.delete: could not save what is left of {id}: {err:?}");
    }
    state.session_manager.notify_list_changed();
}

/// For a resume that could not look at the row: records `residue` only when an earlier run found
/// nothing, so it never replaces what that run found.
async fn record_if_unknown(
    state: &AppState,
    id: &str,
    known: &[DeleteResidue],
    residue: DeleteResidue,
) {
    if known.is_empty() {
        record(state, id, vec![residue]).await;
    }
}

/// Runs the steps in order and removes the row only when all of them succeeded. A step that
/// cannot finish is recorded as residue in one write and the row stays; later steps do not run,
/// so a Session never loses its Conversation files while its worktree is still there.
pub(super) async fn run_steps(
    state: &AppState,
    session: &Session,
    repository: &Repository,
) -> Result<(), IpcError> {
    let id = &session.id;
    let binding = project_binding(session)?;
    let worktree = Path::new(binding.worktree_path);
    // Immediately before the removal, so work added since the marker was written (or since the
    // resume's early check) is never removed unseen.
    let stored = state
        .registry
        .lock()
        .await
        .get_session(id)
        .and_then(|row| row.delete_pending.clone());
    let Some(stored) = stored else {
        return Err(incomplete("This Session is not marked for deletion."));
    };
    if exceeds_confirmed(repository, worktree, binding.branch, &stored).await {
        record(state, id, vec![DeleteResidue::NeedsConfirm]).await;
        return Err(confirm_required(MORE_THAN_CONFIRMED));
    }
    if let Err(err) =
        remove_session_worktree(Path::new(&repository.path), worktree, binding.branch, true).await
    {
        // The branch is deleted after the folder, so a folder that is gone means the branch failed.
        let folder_left = tokio::fs::try_exists(worktree).await.unwrap_or(true);
        let residue = if folder_left {
            DeleteResidue::Worktree
        } else {
            DeleteResidue::Branch
        };
        record(state, id, vec![residue]).await;
        return Err(map_git_error(err));
    }

    if let Some(session_dir) = &session.session_dir {
        let left = remove_conversation_files(state, session, session_dir).await;
        if !left.is_empty() {
            record(state, id, vec![DeleteResidue::Conversation]).await;
            return Err(incomplete(&format!(
                "Refract removed the worktree but could not remove the Conversation files in {}. Choose Retry.",
                left.join(", ")
            )));
        }
    }

    // Before the registry entry goes, so a synthesis still in flight cannot recreate the cache folder.
    if let Some(agent) = state.session_manager.get_agent(id) {
        crate::session::subagents::discard_synthesis_cache(&agent).await;
    }
    let removed = state.registry.lock().await.remove_session(id).await;
    if let Err(err) = removed {
        // The row survives, so say what is left; otherwise it sits marked with nothing to retry.
        record(state, id, vec![DeleteResidue::Row]).await;
        return Err(map_registry_error(err));
    }
    set_marked(id, false);
    Ok(())
}

async fn remove_conversation_files(
    state: &AppState,
    session: &Session,
    session_dir: &str,
) -> Vec<String> {
    let Some(root) = crate::ipc::conversations_delete::omp_sessions_root() else {
        log::warn!(
            "sessions.delete: no Sessions folder to bound the log removal; left {session_dir} in place"
        );
        return vec![session_dir.to_string()];
    };
    let shared = {
        let registry = state.registry.lock().await;
        shares_session_dir(&registry.snapshot().sessions, session)
    };
    delete_session_logs(session_dir, shared, &root).await
}

/// Resumes every row still marked, one at a time, without asking again (FR-558). Runs after the
/// first frame, so a slow disk never delays it.
pub async fn resume_pending(state: AppState) {
    let rows = state.registry.lock().await.delete_pending_sessions();
    for session in rows {
        resume_one(&state, session).await;
    }
}

async fn resume_one(state: &AppState, session: Session) {
    let id = session.id.clone();
    let Some(pending) = session.delete_pending.clone() else {
        return;
    };
    let binding = project_binding(&session).ok();
    let repository = match &binding {
        Some(b) => state
            .registry
            .lock()
            .await
            .get_repository(b.repository_id)
            .cloned(),
        None => None,
    };
    let (Some(binding), Some(repository)) = (binding, repository) else {
        log::warn!("sessions.delete: cannot resume {id}: its Project or worktree is not known");
        record_if_unknown(state, &id, &pending.residue, DeleteResidue::Worktree).await;
        return;
    };
    let worktree = Path::new(binding.worktree_path);

    let Ok(claim) = delete_in_flight::claim(&id) else {
        return;
    };
    let write_guard = match crate::fs::worktree_access::write_guard_bounded(&id).await {
        Ok(guard) => guard,
        Err(err) => {
            log::warn!("sessions.delete: cannot resume {id}: {}", err.message);
            record_if_unknown(state, &id, &pending.residue, DeleteResidue::Worktree).await;
            return;
        }
    };

    if let Some(residue) = refusal_residue(&repository, worktree, binding.branch, &pending).await {
        record(state, &id, vec![residue]).await;
        return;
    }

    let worktree_guard =
        crate::fs::explorer_watch_state::begin_worktree_operation(state.app_handle.clone(), &id);
    crate::fs::git_changes_watch_state::stop_watcher(&id);
    crate::process::pid_records::remove_process_records_for_session(&id).await;
    delete_in_flight::finish(
        state.clone(),
        session,
        repository,
        write_guard,
        worktree_guard,
        claim,
    )
    .await;
}

/// True when the worktree now holds more than the marker confirmed, or cannot be checked: a check
/// that cannot answer cannot show the worktree lost nothing, so it asks again.
async fn exceeds_confirmed(
    repository: &Repository,
    worktree: &Path,
    branch: &str,
    pending: &DeletePending,
) -> bool {
    match live_check(repository, worktree, branch).await {
        Ok(check) => {
            check.uncommitted_files > pending.confirmed_uncommitted
                || check.unpushed_commits > pending.confirmed_unpushed
        }
        Err(_) => true,
    }
}

/// Why a marked delete must not run again unasked: a named holder, or more to lose than the
/// developer confirmed. `None` means the steps may run.
async fn refusal_residue(
    repository: &Repository,
    worktree: &Path,
    branch: &str,
    pending: &DeletePending,
) -> Option<DeleteResidue> {
    if let Err(err) = check_named_holders(Path::new(&repository.path), worktree, &[]).await {
        return Some(if err.code == GitErrorCode::WorktreeHeld {
            DeleteResidue::Held
        } else {
            DeleteResidue::Worktree
        });
    }
    exceeds_confirmed(repository, worktree, branch, pending)
        .await
        .then_some(DeleteResidue::NeedsConfirm)
}

#[cfg(test)]
#[path = "delete_pending.test.rs"]
mod tests;
