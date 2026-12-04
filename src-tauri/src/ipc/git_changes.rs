// IPC handlers for `gitChanges.*`: list, stage/unstage, stageAll/unstageAll, discard, commit, diff, and watcher lifecycle.
// Mutating handlers call `finish_mutation`: the readout's `changes` chip updates and the panel and Explorer refetch.

use std::path::PathBuf;

use serde_json::{json, Value};

use crate::fs::git_changes_watch_state::{self as watch_state, notify_refresh};
use crate::fs::worktree_access::{read_guard_bounded, write_guard_bounded};
use crate::git::changes_diff::diff_text;
use crate::git::changes_discard::{discard_files, DiscardGroup};
use crate::git::changes_status::{
    commit as git_commit, read_changes_status, stage_files, unstage_files,
};
use crate::git::git::{GitError, GitErrorCode};
use crate::git::repo_trust::RepoTrust;
use crate::omp::commit_message::{
    cancel as cancel_commit_message, generate as generate_commit_message,
};
use crate::session::readout::schedule_readout_update;

use super::{
    arg_str, invalid_argument, map_git_error, not_found, AppState, Dispatcher, HandlerFuture,
    IpcError,
};

pub(super) const MAX_SESSION_ID_LENGTH: usize = 256;
/// Matches `ipc::file_explorer`'s path cap; kept separate so the two can change independently.
const MAX_PATH_LENGTH: usize = 4096;
/// Bounds paths per `stage`/`unstage` call to cap request size.
const MAX_PATHS_PER_CALL: usize = 10_000;
/// Caps commit message length; git does not enforce one on stdin.
const MAX_COMMIT_MESSAGE_LENGTH: usize = 100_000;
/// Caps the group name; the exact match in `stageAll` rejects anything else.
const MAX_GROUP_LENGTH: usize = 32;

pub fn register(d: &mut Dispatcher) {
    d.register("gitChanges.discard", git_changes_discard);
    d.register("gitChanges.list", git_changes_list);
    d.register("gitChanges.stage", git_changes_stage);
    d.register("gitChanges.unstage", git_changes_unstage);
    d.register("gitChanges.stageAll", git_changes_stage_all);
    d.register("gitChanges.unstageAll", git_changes_unstage_all);
    d.register("gitChanges.commit", git_changes_commit);
    d.register("gitChanges.diff", git_changes_diff);
    d.register("gitChanges.ensureWatching", git_changes_ensure_watching);
    d.register("gitChanges.stopWatching", git_changes_stop_watching);
    d.register(
        "gitChanges.generateCommitMessage",
        git_changes_generate_commit_message,
    );
    d.register(
        "gitChanges.cancelCommitMessage",
        git_changes_cancel_commit_message,
    );
}

pub(super) fn require_str(
    args: &[Value],
    index: usize,
    max_len: usize,
    type_msg: &'static str,
    size_msg: &'static str,
) -> Result<String, IpcError> {
    match arg_str(args, index) {
        Some(s) if s.len() <= max_len => Ok(s.to_string()),
        Some(_) => Err(invalid_argument(size_msg)),
        None => Err(invalid_argument(type_msg)),
    }
}

fn require_paths(
    args: &[Value],
    index: usize,
    type_msg: &'static str,
) -> Result<Vec<String>, IpcError> {
    let raw = args
        .get(index)
        .and_then(Value::as_array)
        .ok_or_else(|| invalid_argument(type_msg))?;
    if raw.len() > MAX_PATHS_PER_CALL {
        return Err(invalid_argument(
            "This request named too many paths at once",
        ));
    }
    let mut paths = Vec::with_capacity(raw.len());
    for value in raw {
        let s = value.as_str().ok_or_else(|| invalid_argument(type_msg))?;
        if s.len() > MAX_PATH_LENGTH {
            return Err(invalid_argument("This request named an oversized path"));
        }
        paths.push(s.to_string());
    }
    Ok(paths)
}

/// Looks up a Session's worktree and Base branch; `Err(not_found)` only when the Session is gone.
pub(super) async fn session_context(
    state: &AppState,
    session_id: &str,
) -> Result<(PathBuf, String, bool), IpcError> {
    let registry = state.registry.lock().await;
    let session = registry
        .get_session(session_id)
        .ok_or_else(|| not_found("This Session no longer exists"))?;
    let binding = super::project_session::repo_binding(session)?;
    Ok((
        PathBuf::from(binding.worktree_path),
        binding.base_branch.to_string(),
        session.archived_at.is_some(),
    ))
}

/// Whether the Session's repository-local hooks may run: a fork branch stays untrusted whatever the
/// Project's own decision.
pub(super) async fn session_trust(
    state: &AppState,
    session_id: &str,
) -> Result<RepoTrust, IpcError> {
    let registry = state.registry.lock().await;
    let session = registry
        .get_session(session_id)
        .ok_or_else(|| not_found("This Session no longer exists"))?;
    Ok(RepoTrust::of(registry.loads_project_config(session)))
}

/// Stage, unstage and discard change only `.git` and the index, so no watcher notices them (#1842).
pub(super) async fn finish_mutation(state: &AppState, session_id: &str) {
    schedule_readout_update(&state.session_manager.get_or_create_agent(session_id)).await;
    notify_refresh(&state.app_handle, session_id);
}

pub fn git_changes_list(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.list expects a string sessionId",
            "gitChanges.list rejected an oversized sessionId",
        )?;
        let (worktree_path, base_branch, _archived) = session_context(&state, &session_id).await?;
        // Never throws: `None` means a normal "not available" state, not an IPC error.
        let snapshot = match read_guard_bounded(&session_id).await {
            Ok(_guard) => read_changes_status(&worktree_path, &base_branch).await,
            Err(_) => None,
        };
        Ok(json!({ "snapshot": snapshot }))
    })
}

pub fn git_changes_stage(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.stage expects a string sessionId and a string[] paths",
            "gitChanges.stage rejected an oversized sessionId",
        )?;
        let paths = require_paths(
            &args,
            1,
            "gitChanges.stage expects a string sessionId and a string[] paths",
        )?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        {
            let _guard = read_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            stage_files(&worktree_path, &paths)
                .await
                .map_err(map_git_error)?;
        }
        finish_mutation(&state, &session_id).await;
        Ok(Value::Null)
    })
}

pub fn git_changes_unstage(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.unstage expects a string sessionId and a string[] paths",
            "gitChanges.unstage rejected an oversized sessionId",
        )?;
        let paths = require_paths(
            &args,
            1,
            "gitChanges.unstage expects a string sessionId and a string[] paths",
        )?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        {
            let _guard = read_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            unstage_files(&worktree_path, &paths)
                .await
                .map_err(map_git_error)?;
        }
        finish_mutation(&state, &session_id).await;
        Ok(Value::Null)
    })
}

/// Stages all of `group` ('changes' or 'untracked'), re-reading its status server-side.
pub fn git_changes_stage_all(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.stageAll expects a string sessionId and a string group",
            "gitChanges.stageAll rejected an oversized sessionId",
        )?;
        let group = require_str(
            &args,
            1,
            MAX_GROUP_LENGTH,
            "gitChanges.stageAll expects a string sessionId and a string group",
            "gitChanges.stageAll rejected an oversized group",
        )?;
        let (worktree_path, base_branch, _archived) = session_context(&state, &session_id).await?;
        {
            let _guard = read_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            let Some(snapshot) = read_changes_status(&worktree_path, &base_branch).await else {
                // A `None` status read is an error here, never a silent success.
                return Err(map_git_error(GitError::new(
                    GitErrorCode::GitFailed,
                    "Couldn't read this worktree's Git status",
                )));
            };
            let paths: Vec<String> = match group.as_str() {
                "changes" => snapshot
                    .groups
                    .changes
                    .into_iter()
                    .map(|entry| entry.path)
                    .collect(),
                "untracked" => snapshot
                    .groups
                    .untracked
                    .into_iter()
                    .map(|entry| entry.path)
                    .collect(),
                _ => {
                    return Err(invalid_argument(
                        "gitChanges.stageAll group must be \"changes\" or \"untracked\"",
                    ))
                }
            };
            stage_files(&worktree_path, &paths)
                .await
                .map_err(map_git_error)?;
        }
        finish_mutation(&state, &session_id).await;
        Ok(Value::Null)
    })
}

pub fn git_changes_unstage_all(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.unstageAll expects a string sessionId",
            "gitChanges.unstageAll rejected an oversized sessionId",
        )?;
        let (worktree_path, base_branch, _archived) = session_context(&state, &session_id).await?;
        {
            let _guard = read_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            let Some(snapshot) = read_changes_status(&worktree_path, &base_branch).await else {
                // Same as the stageAll branch: a failed status read must not look like success.
                return Err(map_git_error(GitError::new(
                    GitErrorCode::GitFailed,
                    "Couldn't read this worktree's Git status",
                )));
            };
            let paths: Vec<String> = snapshot
                .groups
                .staged
                .into_iter()
                .map(|entry| entry.path)
                .collect();
            unstage_files(&worktree_path, &paths)
                .await
                .map_err(map_git_error)?;
        }
        finish_mutation(&state, &session_id).await;
        Ok(Value::Null)
    })
}

/// Validates every `gitChanges.discard` argument before any Session or disk access.
fn parse_discard_args(args: &[Value]) -> Result<(String, DiscardGroup, Vec<String>), IpcError> {
    const TYPE_MSG: &str =
        "gitChanges.discard expects a string sessionId, a string group and a string[] paths";
    let session_id = require_str(
        args,
        0,
        MAX_SESSION_ID_LENGTH,
        TYPE_MSG,
        "gitChanges.discard rejected an oversized sessionId",
    )?;
    let group = require_str(
        args,
        1,
        MAX_GROUP_LENGTH,
        TYPE_MSG,
        "gitChanges.discard rejected an oversized group",
    )?;
    let group = DiscardGroup::parse(&group).ok_or_else(|| {
        invalid_argument(
            "gitChanges.discard group must be \"changes\", \"staged\" or \"untracked\"",
        )
    })?;
    let paths = require_paths(args, 2, TYPE_MSG)?;
    Ok((session_id, group, paths))
}

/// Restores or deletes the named files of one group (#1839); unrecoverable, so the renderer confirms first.
pub fn git_changes_discard(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (session_id, group, paths) = parse_discard_args(&args)?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        {
            // Write guard: a delete must not interleave with readers of the files being removed.
            let _guard = write_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            discard_files(&worktree_path, group, &paths)
                .await
                .map_err(map_git_error)?;
        }
        finish_mutation(&state, &session_id).await;
        Ok(Value::Null)
    })
}

/// `amend` is optional: absent or `null` is a plain commit.
fn parse_amend(args: &[Value]) -> Result<bool, IpcError> {
    match args.get(2) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(amend)) => Ok(*amend),
        Some(_) => Err(invalid_argument(
            "gitChanges.commit expects a boolean amend",
        )),
    }
}

pub fn git_changes_commit(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.commit expects a string sessionId, a string message and an optional boolean amend",
            "gitChanges.commit rejected an oversized sessionId",
        )?;
        let message = require_str(
            &args,
            1,
            MAX_COMMIT_MESSAGE_LENGTH,
            "gitChanges.commit expects a string sessionId, a string message and an optional boolean amend",
            "gitChanges.commit rejected an oversized message",
        )?;
        if message.trim().is_empty() {
            return Err(invalid_argument(
                "gitChanges.commit requires a non-empty message",
            ));
        }
        let amend = parse_amend(&args)?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        let trust = session_trust(&state, &session_id).await?;
        {
            let _guard = read_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            git_commit(trust, &worktree_path, &message, amend)
                .await
                .map_err(map_git_error)?;
        }
        schedule_readout_update(&state.session_manager.get_or_create_agent(&session_id)).await;
        Ok(Value::Null)
    })
}

/// Refuses a generation the developer switched off in Settings.
fn require_enabled(enabled: bool) -> Result<(), IpcError> {
    if enabled {
        return Ok(());
    }
    Err(IpcError::new(
        "disabled",
        "AI commit messages are turned off in Settings.",
    ))
}

/// `omp commit` loads the worktree's hooks and extensions and has no switch to stop that, so it
/// only runs where the Project's agent configuration may load (FR-607).
fn require_project_config_trusted(trusted: bool) -> Result<(), IpcError> {
    if trusted {
        return Ok(());
    }
    Err(IpcError::new(
        "untrusted-project",
        "Trust this Project to generate a commit message: the command runs the programs its folder names at startup.",
    ))
}

/// Runs `omp commit --dry-run` on a throwaway index and resolves when the run ends; the user's
/// staged selection is never touched. Refuses while the `aiCommitMessage` setting is off.
pub fn git_changes_generate_commit_message(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.generateCommitMessage expects a string sessionId",
            "gitChanges.generateCommitMessage rejected an oversized sessionId",
        )?;
        require_enabled(state.settings.lock().await.ai_commit_message_enabled())?;
        let loads_project_config = {
            let registry = state.registry.lock().await.snapshot();
            registry
                .sessions
                .iter()
                .find(|s| s.id == session_id)
                .is_some_and(|s| s.loads_project_config(&registry.repositories))
        };
        require_project_config_trusted(loads_project_config)?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        let message = generate_commit_message(&session_id, &worktree_path)
            .await
            .map_err(|err| IpcError::new(err.code, err.message))?;
        Ok(serde_json::to_value(message).expect("The result is always JSON-serialisable"))
    })
}

/// Stops the Session's running generation; succeeds when none is running.
pub fn git_changes_cancel_commit_message(_state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.cancelCommitMessage expects a string sessionId",
            "gitChanges.cancelCommitMessage rejected an oversized sessionId",
        )?;
        cancel_commit_message(&session_id);
        Ok(Value::Null)
    })
}

/// Returns one file's diff; `untracked` files are synthesised as added lines, with the path resolved symlink-safely.
/// A symlink leaf is shown as its target text, never followed.
pub fn git_changes_diff(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.diff expects a string sessionId, a string path, a boolean staged and a boolean untracked",
            "gitChanges.diff rejected an oversized sessionId",
        )?;
        let path = require_str(
            &args,
            1,
            MAX_PATH_LENGTH,
            "gitChanges.diff expects a string sessionId, a string path, a boolean staged and a boolean untracked",
            "gitChanges.diff rejected an oversized path",
        )?;
        let staged = args.get(2).and_then(Value::as_bool).unwrap_or(false);
        let untracked = args.get(3).and_then(Value::as_bool).unwrap_or(false);
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        // A refused guard surfaces as the busy error: the diff `reason` set is a closed wire enum (#1157).
        let _guard = read_guard_bounded(&session_id)
            .await
            .map_err(map_git_error)?;
        let (patch, reason) = diff_text(&worktree_path, &path, staged, untracked)
            .await
            .map_err(map_git_error)?;
        Ok(json!({ "patch": patch, "reason": reason }))
    })
}

pub fn git_changes_ensure_watching(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.ensureWatching expects a string sessionId",
            "gitChanges.ensureWatching rejected an oversized sessionId",
        )?;
        let (worktree_path, _base_branch, archived) = session_context(&state, &session_id).await?;
        watch_state::ensure_watcher(
            state.app_handle.clone(),
            &session_id,
            &worktree_path,
            archived,
        );
        Ok(Value::Null)
    })
}

pub fn git_changes_stop_watching(_state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.stopWatching expects a string sessionId",
            "gitChanges.stopWatching rejected an oversized sessionId",
        )?;
        watch_state::stop_watcher(&session_id);
        Ok(Value::Null)
    })
}

#[cfg(test)]
#[path = "git_changes_tests.rs"]
mod tests;
