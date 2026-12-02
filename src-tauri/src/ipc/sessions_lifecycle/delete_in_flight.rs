// Background half of `sessions.delete`: the handler runs the refusal checks, then hands the removal here.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard};

use tokio::sync::OwnedRwLockWriteGuard;

use crate::fs::explorer_watch_state::{WorktreeOperationGuard, WorktreeOperationOutcome};
use crate::git::worktree_delete::remove_session_worktree;
use crate::ipc::{map_git_error, map_registry_error, AppState, IpcError};
use crate::store::registry::{Repository, Session};

use super::sessions_delete_support::{
    delete_session_logs, on_worktree_released, shares_session_dir,
};

static IN_FLIGHT: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));
/// Why the last removal of each Session failed, for a caller that waits on it (Session cleanup).
/// One entry per Session at most: a new claim clears it and `take_failure` removes it.
static FAILURES: LazyLock<Mutex<HashMap<String, IpcError>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// A poisoned lock only means another thread panicked mid-insert; the set itself is still valid.
fn in_flight() -> MutexGuard<'static, HashSet<String>> {
    IN_FLIGHT.lock().unwrap_or_else(|err| err.into_inner())
}

/// True while `id` has a background removal running.
pub fn is_deleting(id: &str) -> bool {
    in_flight().contains(id)
}

/// Every Session id with a removal running, sorted so the answer is stable.
pub fn deleting_ids() -> Vec<String> {
    let mut ids: Vec<String> = in_flight().iter().cloned().collect();
    ids.sort();
    ids
}

/// True while any removal runs; the quit guard asks before the app exits.
pub fn any_in_flight() -> bool {
    !in_flight().is_empty()
}

/// Holds `id` in the in-flight set until dropped, so every early return unmarks it.
pub struct Claim {
    id: String,
}

impl Drop for Claim {
    fn drop(&mut self) {
        in_flight().remove(&self.id);
    }
}

/// Claims `id`; refuses when a removal for it is already running.
pub fn claim(id: &str) -> Result<Claim, IpcError> {
    if !in_flight().insert(id.to_string()) {
        return Err(already_deleting());
    }
    failures().remove(id);
    Ok(Claim { id: id.to_string() })
}

fn failures() -> MutexGuard<'static, HashMap<String, IpcError>> {
    FAILURES.lock().unwrap_or_else(|err| err.into_inner())
}

/// The failure the last removal of `id` ended with, once, if it ended in one.
pub fn take_failure(id: &str) -> Option<IpcError> {
    failures().remove(id)
}

/// The code every refusal for a Session whose removal is running carries, so callers match it
/// instead of the message text.
pub const ALREADY_DELETING: &str = "already-deleting";

fn already_deleting() -> IpcError {
    IpcError::new(ALREADY_DELETING, "This Session is already being deleted.")
}

/// The refusal every lifecycle handler gives for a Session whose removal is running.
pub fn refuse_if_deleting(id: &str) -> Result<(), IpcError> {
    if is_deleting(id) {
        return Err(already_deleting());
    }
    Ok(())
}

/// Starts the removal and returns at once. The spawned task owns the guards and the claim until it
/// ends, so no reader or lifecycle operation can touch the worktree meanwhile.
pub fn start(
    state: AppState,
    session: Session,
    repository: Repository,
    write_guard: OwnedRwLockWriteGuard<()>,
    worktree_guard: WorktreeOperationGuard,
    claim: Claim,
) {
    let id = session.id.clone();
    state.session_manager.notify_list_changed();

    tokio::spawn(async move {
        // The removal runs in its own task, so a panic surfaces as a JoinError here instead of
        // leaving the id marked and the renderer waiting for an event that never comes.
        let removal = tokio::spawn(remove(
            state.clone(),
            session,
            repository,
            write_guard,
            worktree_guard,
        ))
        .await;
        let outcome = removal.unwrap_or_else(|err| {
            log::error!("sessions.delete: removal task for {id} ended abnormally: {err}");
            Err(IpcError::new(
                "git-failed",
                "Deleting this Session stopped unexpectedly.",
            ))
        });
        if let Err(err) = &outcome {
            failures().insert(id.clone(), IpcError::new(err.code, err.message.clone()));
        }
        drop(claim);
        match outcome {
            Ok(()) => state.session_manager.emit_session_deleted(&id),
            Err(err) => {
                state
                    .session_manager
                    .emit_session_delete_failed(&id, err.code, &err.message)
            }
        }
        state.session_manager.notify_list_changed();
    });
}

/// Removes the worktree, its Conversation files, then the registry entry. On failure the worktree
/// guard drops unfinished, which resets the Explorer as a failed foreground delete did.
async fn remove(
    state: AppState,
    session: Session,
    repository: Repository,
    _write_guard: OwnedRwLockWriteGuard<()>,
    worktree_guard: WorktreeOperationGuard,
) -> Result<(), IpcError> {
    let id = &session.id;
    let binding = super::super::project_session::project_binding(&session)?;
    // Before the worktree goes, while the file can still be hash-checked and removed; a refused
    // delete only costs a file the next launch writes again.
    let data_dir = state.registry.lock().await.data_dir().to_path_buf();
    if let Some(target) =
        crate::mcp_policy::Target::for_session(Path::new(binding.worktree_path), &data_dir, id)
    {
        crate::mcp_policy::cleanup(&target).await;
    }
    remove_session_worktree(
        Path::new(&repository.path),
        Path::new(binding.worktree_path),
        binding.branch,
        true,
    )
    .await
    .map_err(map_git_error)?;

    if let Some(session_dir) = &session.session_dir {
        match crate::ipc::conversations_delete::omp_sessions_root() {
            Some(root) => {
                let shared = {
                    let registry = state.registry.lock().await;
                    shares_session_dir(&registry.snapshot().sessions, &session)
                };
                delete_session_logs(session_dir, shared, &root).await;
            }
            None => log::warn!(
                "sessions.delete: no Sessions folder to bound the log removal; left {session_dir} in place"
            ),
        }
    }

    // Before the registry entry goes, so a synthesis still in flight cannot recreate the cache folder.
    if let Some(agent) = state.session_manager.get_agent(id) {
        crate::session::subagents::discard_synthesis_cache(&agent).await;
    }
    let data_dir = {
        let mut registry = state.registry.lock().await;
        registry
            .remove_session(id)
            .await
            .map_err(map_registry_error)?;
        registry.data_dir().to_path_buf()
    };
    state.session_manager.remove_agent(id);
    crate::session::subagents_synthesis_cache::remove_session_cache(&data_dir, id).await;
    // After the agent is gone, so nothing live can write the file back; the registry entry is
    // already removed, so a failure here only leaves an orphan file and must not fail the delete.
    if let Err(err) = state.session_manager.checklists().discard(id).await {
        log::warn!("sessions.delete: could not remove the checklist file for {id}: {err}");
    }
    // Drop this Session's absolute-path allow-list entry, so the map does not grow.
    crate::ipc::file_attachments::forget_session(id);
    // Disk-reclaim hook, as for archive (#657, #658). Success only.
    on_worktree_released(id);
    worktree_guard.finish(WorktreeOperationOutcome::Forgotten);
    Ok(())
}

#[cfg(test)]
#[path = "delete_in_flight.test.rs"]
mod tests;
