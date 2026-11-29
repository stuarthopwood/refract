// `sessions.syncStatus` and `sessions.pullDefault` (#1169): the Pull button's count and its merge.

use std::path::PathBuf;

use serde_json::{json, Value};

use crate::fs::worktree_access::write_guard_bounded;
use crate::git::git::GitError;
use crate::git::sync_default::{
    behind_default, fetch_default, is_dirty, merge_default, MergeMode, MergeOutcome,
};
use crate::git::worktrees::default_branch;
use crate::session::readout::schedule_readout_update;
use crate::session::SessionStatus;

use super::{
    arg_str, invalid_argument, map_git_error, not_found, AppState, Dispatcher, HandlerFuture,
    IpcError,
};

const MAX_SESSION_ID_LENGTH: usize = 256;

pub fn register(d: &mut Dispatcher) {
    d.register("sessions.syncStatus", sessions_sync_status);
    d.register("sessions.pullDefault", sessions_pull_default);
}

struct SyncContext {
    worktree: PathBuf,
    repository_id: String,
    branch: String,
    /// Fallback name when the default branch cannot be resolved.
    base_branch: String,
}

fn session_id_arg(args: &[Value], method: &str) -> Result<String, IpcError> {
    match arg_str(args, 0) {
        Some(id) if id.len() <= MAX_SESSION_ID_LENGTH => Ok(id.to_string()),
        Some(_) => Err(invalid_argument(format!(
            "{method} rejected an oversized sessionId"
        ))),
        None => Err(invalid_argument(format!(
            "{method} expects a string sessionId"
        ))),
    }
}

async fn sync_context(state: &AppState, session_id: &str) -> Result<SyncContext, IpcError> {
    let registry = state.registry.lock().await;
    let session = registry
        .get_session(session_id)
        .ok_or_else(|| not_found(format!("Session not found: {session_id}")))?;
    let binding = super::project_session::repo_binding(session)?;
    Ok(SyncContext {
        worktree: PathBuf::from(binding.worktree_path),
        repository_id: binding.repository_id.to_string(),
        branch: binding.branch.to_string(),
        base_branch: binding.base_branch.to_string(),
    })
}

/// A turn running outranks a dirty worktree: the agent may be about to change files.
async fn blocked_reason(
    state: &AppState,
    session_id: &str,
    ctx: &SyncContext,
) -> Option<&'static str> {
    let status = state
        .session_manager
        .get_or_create_agent(session_id)
        .status()
        .await;
    if matches!(status, SessionStatus::Working | SessionStatus::NeedsYou) {
        return Some("turn-running");
    }
    is_dirty(&ctx.worktree).await.then_some("dirty")
}

async fn resolve_default(ctx: &SyncContext) -> Result<String, GitError> {
    default_branch(&ctx.worktree).await
}

pub fn sessions_sync_status(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = session_id_arg(&args, "sessions.syncStatus")?;
        let ctx = sync_context(&state, &session_id).await?;
        let blocked = blocked_reason(&state, &session_id, &ctx).await;
        let Ok(default) = resolve_default(&ctx).await else {
            return Ok(json!({
                "behind": null,
                "defaultBranch": ctx.base_branch,
                "onDefault": false,
                "blockedReason": blocked,
            }));
        };
        let fetched = fetch_default(&ctx.repository_id, &ctx.worktree, &default).await;
        let behind = if fetched {
            behind_default(&ctx.worktree, &default).await
        } else {
            None
        };
        Ok(json!({
            "behind": behind,
            "defaultBranch": default,
            "onDefault": ctx.branch == default,
            "blockedReason": blocked,
        }))
    })
}

pub fn sessions_pull_default(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = session_id_arg(&args, "sessions.pullDefault")?;
        let ctx = sync_context(&state, &session_id).await?;
        let default = resolve_default(&ctx).await.map_err(map_git_error)?;
        let blocked = |reason: &str| json!({ "status": "blocked", "reason": reason, "defaultBranch": default });
        if let Some(reason) = blocked_reason(&state, &session_id, &ctx).await {
            return Ok(blocked(reason));
        }
        // The fetch writes only remote-tracking refs, so it stays outside the write guard.
        if !fetch_default(&ctx.repository_id, &ctx.worktree, &default).await {
            return Err(map_git_error(GitError::new(
                crate::git::git::GitErrorCode::GitFailed,
                format!("Could not fetch origin/{default}"),
            )));
        }
        let outcome = {
            let _guard = write_guard_bounded(&session_id)
                .await
                .map_err(map_git_error)?;
            // The agent may have started a turn or touched a file during the fetch.
            if let Some(reason) = blocked_reason(&state, &session_id, &ctx).await {
                return Ok(blocked(reason));
            }
            merge_default(&ctx.worktree, &default, ctx.branch == default)
                .await
                .map_err(map_git_error)?
        };
        schedule_readout_update(&state.session_manager.get_or_create_agent(&session_id)).await;
        crate::fs::git_changes_watch_state::notify_refresh(&state.app_handle, &session_id);
        Ok(match outcome {
            MergeOutcome::UpToDate => json!({ "status": "up-to-date", "defaultBranch": default }),
            MergeOutcome::Merged { mode, commits } => json!({
                "status": "merged",
                "mode": match mode {
                    MergeMode::FastForward => "fast-forward",
                    MergeMode::Merge => "merge",
                },
                "commits": commits,
                "defaultBranch": default,
            }),
            MergeOutcome::Conflict(files) => {
                json!({ "status": "conflict", "files": files, "defaultBranch": default })
            }
        })
    })
}
