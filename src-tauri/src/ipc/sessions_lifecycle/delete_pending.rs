// Step runner and startup resume for a Session delete that is marked on its registry row (#657,
// FR-556, FR-558): worktree and branch, then Conversation files, then the row.

use std::collections::HashSet;
use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard};

use crate::git::git::GitErrorCode;
use crate::git::worktree_delete::remove_session_worktree;
use crate::git::worktree_delete_check::delete_check_for_session;
use crate::git::worktree_holders::check_named_holders;
use crate::ipc::project_session::project_binding;
use crate::ipc::{map_git_error, map_registry_error, now_iso8601, AppState, IpcError};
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

/// Adds the rows the registry holds to the mirror, once at start.
fn load_marks(rows: &[Session]) {
    marked().extend(rows.iter().map(|s| s.id.clone()));
}

fn incomplete(message: &str) -> IpcError {
    IpcError::new("delete-incomplete", message)
}

/// Marks the row before anything is touched, with the counts the developer is confirming; a
/// failed write refuses the delete and changes nothing (FR-555). Returns the marker it replaced,
/// which a retried row has.
pub(super) async fn mark(
    state: &AppState,
    session: &Session,
    repository: &Repository,
) -> Result<Option<DeletePending>, IpcError> {
    let binding = project_binding(session)?;
    let check = delete_check_for_session(
        Path::new(&repository.path),
        Path::new(binding.worktree_path),
        binding.branch,
    )
    .await
    .map_err(map_git_error)?;
    let pending = DeletePending::new(
        now_iso8601(),
        check.uncommitted_files,
        check.unpushed_commits,
    );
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

/// Writes `residue` on the row; a failed write is logged, since the marker itself is already saved.
async fn record(state: &AppState, id: &str, residue: Vec<DeleteResidue>) {
    let result = state
        .registry
        .lock()
        .await
        .record_delete_residue(id, residue)
        .await;
    if let Err(err) = result {
        log::warn!("sessions.delete: could not record what is left of {id}: {err:?}");
    }
    state.session_manager.notify_list_changed();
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
    state
        .registry
        .lock()
        .await
        .remove_session(id)
        .await
        .map_err(map_registry_error)?;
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
    load_marks(&rows);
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
        record(state, &id, vec![DeleteResidue::Worktree]).await;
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
            record(state, &id, vec![DeleteResidue::Worktree]).await;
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

/// Why a marked delete must not run again unasked: a named holder, or more to lose than the
/// developer confirmed. `None` means the steps may run.
async fn refusal_residue(
    repository: &Repository,
    worktree: &Path,
    branch: &str,
    pending: &crate::store::registry::DeletePending,
) -> Option<DeleteResidue> {
    let repo = Path::new(&repository.path);
    if let Err(err) = check_named_holders(repo, worktree, &[]).await {
        return Some(if err.code == GitErrorCode::WorktreeHeld {
            DeleteResidue::Held
        } else {
            DeleteResidue::Worktree
        });
    }
    match delete_check_for_session(repo, worktree, branch).await {
        Ok(check)
            if check.uncommitted_files <= pending.confirmed_uncommitted
                && check.unpushed_commits <= pending.confirmed_unpushed =>
        {
            None
        }
        // A check that cannot answer cannot show the worktree lost nothing, so it asks again.
        _ => Some(DeleteResidue::NeedsConfirm),
    }
}

#[cfg(test)]
#[path = "delete_pending.test.rs"]
mod tests;
