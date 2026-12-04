// `sessions.syncStatus` and `sessions.pullDefault` (#1169): the Pull button's count and its merge.

use std::future::Future;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::fs::worktree_access::write_guard_bounded;
use crate::git::git::{GitError, GitErrorCode};
use crate::git::repo_trust::RepoTrust;
use crate::git::sync_default::{
    behind_default, current_branch, fetch_default, is_dirty, merge_default, MergeMode, MergeOutcome,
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
    /// Fallback name when the default branch cannot be resolved.
    base_branch: String,
    /// An untrusted Project, or a fork branch, runs git without its hooks.
    trust: RepoTrust,
}

/// What a Pull did; `Blocked` means nothing was fetched into the worktree or merged.
#[derive(Debug, PartialEq, Eq)]
enum Pull {
    Blocked(&'static str),
    Done(MergeOutcome),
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
    let trust = RepoTrust::of(registry.loads_project_config(session));
    Ok(SyncContext {
        worktree: PathBuf::from(binding.worktree_path),
        repository_id: binding.repository_id.to_string(),
        base_branch: binding.base_branch.to_string(),
        trust,
    })
}

/// A turn running outranks a dirty worktree: the agent may be about to change files. The turn
/// probe runs first, so a running turn never pays for a status read.
async fn blocked_reason<F, Fut>(worktree: &Path, turn_running: &F) -> Option<&'static str>
where
    F: Fn() -> Fut,
    Fut: Future<Output = bool>,
{
    if turn_running().await {
        return Some("turn-running");
    }
    is_dirty(worktree).await.then_some("dirty")
}

fn is_turn_running(status: SessionStatus) -> bool {
    matches!(status, SessionStatus::Working | SessionStatus::NeedsYou)
}

/// The branch actually checked out now: a stored branch name goes stale when the user switches.
async fn on_default(worktree: &Path, default: &str) -> bool {
    current_branch(worktree).await.as_deref() == Some(default)
}

async fn sync_status<F, Fut>(ctx: &SyncContext, turn_running: &F) -> Value
where
    F: Fn() -> Fut,
    Fut: Future<Output = bool>,
{
    let blocked = blocked_reason(&ctx.worktree, turn_running).await;
    let Ok(default) = default_branch(&ctx.worktree).await else {
        return json!({
            "behind": null,
            "defaultBranch": ctx.base_branch,
            "onDefault": false,
            "blockedReason": blocked,
        });
    };
    let fetched = fetch_default(&ctx.repository_id, &ctx.worktree, &default, ctx.trust).await;
    let behind = if fetched {
        behind_default(&ctx.worktree, &default).await
    } else {
        None
    };
    json!({
        "behind": behind,
        "defaultBranch": default,
        "onDefault": on_default(&ctx.worktree, &default).await,
        "blockedReason": blocked,
    })
}

async fn run_pull<F, Fut>(
    ctx: &SyncContext,
    session_id: &str,
    default: &str,
    turn_running: &F,
) -> Result<Pull, IpcError>
where
    F: Fn() -> Fut,
    Fut: Future<Output = bool>,
{
    if let Some(reason) = blocked_reason(&ctx.worktree, turn_running).await {
        return Ok(Pull::Blocked(reason));
    }
    // The fetch writes only remote-tracking refs, so it stays outside the write guard.
    if !fetch_default(&ctx.repository_id, &ctx.worktree, default, ctx.trust).await {
        return Err(map_git_error(GitError::new(
            GitErrorCode::GitFailed,
            format!("Could not fetch origin/{default}"),
        )));
    }
    let _guard = write_guard_bounded(session_id)
        .await
        .map_err(map_git_error)?;
    // The agent may have started a turn or touched a file during the fetch.
    if let Some(reason) = blocked_reason(&ctx.worktree, turn_running).await {
        return Ok(Pull::Blocked(reason));
    }
    let outcome = merge_default(
        &ctx.worktree,
        default,
        on_default(&ctx.worktree, default).await,
        ctx.trust,
    )
    .await
    .map_err(map_git_error)?;
    Ok(Pull::Done(outcome))
}

fn pull_json(default: &str, pull: &Pull) -> Value {
    match pull {
        Pull::Blocked(reason) => {
            json!({ "status": "blocked", "reason": reason, "defaultBranch": default })
        }
        Pull::Done(MergeOutcome::UpToDate) => {
            json!({ "status": "up-to-date", "defaultBranch": default })
        }
        Pull::Done(MergeOutcome::Merged { mode, commits }) => json!({
            "status": "merged",
            "mode": match mode {
                MergeMode::FastForward => "fast-forward",
                MergeMode::Merge => "merge",
            },
            "commits": commits,
            "defaultBranch": default,
        }),
        Pull::Done(MergeOutcome::Conflict(files)) => {
            json!({ "status": "conflict", "files": files, "defaultBranch": default })
        }
    }
}

pub fn sessions_sync_status(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = session_id_arg(&args, "sessions.syncStatus")?;
        let ctx = sync_context(&state, &session_id).await?;
        let agent = state.session_manager.get_or_create_agent(&session_id);
        let turn_running = || {
            let agent = &agent;
            async move { is_turn_running(agent.status().await) }
        };
        Ok(sync_status(&ctx, &turn_running).await)
    })
}

pub fn sessions_pull_default(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = session_id_arg(&args, "sessions.pullDefault")?;
        let ctx = sync_context(&state, &session_id).await?;
        let default = default_branch(&ctx.worktree).await.map_err(map_git_error)?;
        let agent = state.session_manager.get_or_create_agent(&session_id);
        let turn_running = || {
            let agent = &agent;
            async move { is_turn_running(agent.status().await) }
        };
        let pull = run_pull(&ctx, &session_id, &default, &turn_running).await?;
        if matches!(pull, Pull::Done(_)) {
            schedule_readout_update(&agent).await;
            crate::fs::git_changes_watch_state::notify_refresh(&state.app_handle, &session_id);
        }
        Ok(pull_json(&default, &pull))
    })
}

#[cfg(test)]
#[path = "sessions_sync_tests.rs"]
mod tests;
