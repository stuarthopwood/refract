// IPC handlers for the parts of the Git changes panel that talk to the remote: `gitChanges.headCommit`,
// `gitChanges.push` and `gitChanges.createPullRequest`. One push or pull request runs per Session at a time.

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex, MutexGuard};

use serde_json::{json, Value};

use crate::fs::worktree_access::read_guard_bounded;
use crate::git::head_commit::head_commit;
use crate::git::push::{push, PushOptions};
use crate::github::gh::owner_repo_for;
use crate::github::pr_create::{
    create_pull_request, finish_pull_request, PrCreateError, PrCreateInput,
};
use crate::github::repo_ref::RepoRef;

use super::git_changes::{
    finish_mutation, require_str, session_context, session_trust, MAX_SESSION_ID_LENGTH,
};
use super::pull_requests::map_gh_error;
use super::{invalid_argument, map_git_error, AppState, Dispatcher, HandlerFuture, IpcError};

const PUSH_TYPE_MSG: &str =
    "gitChanges.push expects a string sessionId and optional { forceWithLease: boolean }";
const PULL_REQUEST_TYPE_MSG: &str = "gitChanges.createPullRequest expects a string sessionId and { title: string, body: string, draft: boolean }";

/// GitHub rejects a longer pull request title.
const MAX_TITLE_LENGTH: usize = 256;
/// Every argument shares one Windows command line of at most 32,767 characters, so the body stays well under it.
const MAX_BODY_LENGTH: usize = 20_000;

static IN_FLIGHT: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// A poisoned lock only means another thread panicked mid-insert; the set itself is still valid.
fn in_flight() -> MutexGuard<'static, HashSet<String>> {
    IN_FLIGHT.lock().unwrap_or_else(|err| err.into_inner())
}

/// Holds a Session in the in-flight set until dropped, so every early return releases it.
struct Claim {
    session_id: String,
}

impl Drop for Claim {
    fn drop(&mut self) {
        in_flight().remove(&self.session_id);
    }
}

/// Claims the Session for a push or pull request; a second one is refused with `worktree-busy`.
fn claim(session_id: &str) -> Result<Claim, IpcError> {
    if !in_flight().insert(session_id.to_string()) {
        return Err(IpcError::new(
            "worktree-busy",
            "A push or pull request is already running for this Session.",
        ));
    }
    Ok(Claim {
        session_id: session_id.to_string(),
    })
}

pub fn register(d: &mut Dispatcher) {
    d.register("gitChanges.headCommit", git_changes_head_commit);
    d.register("gitChanges.push", git_changes_push);
    d.register(
        "gitChanges.createPullRequest",
        git_changes_create_pull_request,
    );
}

/// The options object at `index`; absent or `null` is an empty one.
fn options_object(
    args: &[Value],
    index: usize,
    type_msg: &'static str,
) -> Result<serde_json::Map<String, Value>, IpcError> {
    match args.get(index) {
        None | Some(Value::Null) => Ok(serde_json::Map::new()),
        Some(Value::Object(map)) => Ok(map.clone()),
        Some(_) => Err(invalid_argument(type_msg)),
    }
}

fn parse_push_options(args: &[Value]) -> Result<PushOptions, IpcError> {
    let options = options_object(args, 1, PUSH_TYPE_MSG)?;
    let force_with_lease = match options.get("forceWithLease") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(_) => return Err(invalid_argument(PUSH_TYPE_MSG)),
    };
    Ok(PushOptions {
        force_with_lease,
        ..PushOptions::default()
    })
}

/// A validated pull request form: the title is trimmed and non-empty.
#[derive(Debug, PartialEq, Eq)]
struct PullRequestForm {
    title: String,
    body: String,
    draft: bool,
}

fn parse_pull_request_form(args: &[Value]) -> Result<PullRequestForm, IpcError> {
    let input = match args.get(1) {
        Some(Value::Object(map)) => map,
        _ => return Err(invalid_argument(PULL_REQUEST_TYPE_MSG)),
    };
    let (Some(title), Some(body), Some(draft)) = (
        input.get("title").and_then(Value::as_str),
        input.get("body").and_then(Value::as_str),
        input.get("draft").and_then(Value::as_bool),
    ) else {
        return Err(invalid_argument(PULL_REQUEST_TYPE_MSG));
    };
    let title = title.trim();
    if title.is_empty() {
        return Err(invalid_argument(
            "gitChanges.createPullRequest requires a non-empty title",
        ));
    }
    if title.chars().count() > MAX_TITLE_LENGTH {
        return Err(invalid_argument(
            "gitChanges.createPullRequest rejected an oversized title",
        ));
    }
    if body.len() > MAX_BODY_LENGTH {
        return Err(invalid_argument(
            "gitChanges.createPullRequest rejected an oversized body",
        ));
    }
    Ok(PullRequestForm {
        title: title.to_string(),
        body: body.to_string(),
        draft,
    })
}

fn map_create_error(err: PrCreateError) -> IpcError {
    match err {
        PrCreateError::Push(err) => map_git_error(err),
        PrCreateError::Gh(err) => map_gh_error(err),
    }
}

/// HEAD's message and whether the remote already has it, for the amend checkbox.
pub fn git_changes_head_commit(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            "gitChanges.headCommit expects a string sessionId",
            "gitChanges.headCommit rejected an oversized sessionId",
        )?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        let _guard = read_guard_bounded(&session_id)
            .await
            .map_err(map_git_error)?;
        let head = head_commit(&worktree_path).await.map_err(map_git_error)?;
        Ok(serde_json::to_value(head).expect("The result is always JSON-serialisable"))
    })
}

/// Pushes the Session's branch to `origin`; a force is always with a lease.
pub fn git_changes_push(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            PUSH_TYPE_MSG,
            "gitChanges.push rejected an oversized sessionId",
        )?;
        let options = parse_push_options(&args)?;
        let (worktree_path, _base_branch, _archived) = session_context(&state, &session_id).await?;
        let trust = session_trust(&state, &session_id).await?;
        let _claim = claim(&session_id)?;
        push(
            &session_id,
            &worktree_path,
            PushOptions { trust, ..options },
        )
        .await
        .map_err(map_git_error)?;
        finish_mutation(&state, &session_id).await;
        Ok(Value::Null)
    })
}

/// Pushes the branch and opens its pull request against the Session's Base branch, or returns the
/// one it already has.
pub fn git_changes_create_pull_request(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = require_str(
            &args,
            0,
            MAX_SESSION_ID_LENGTH,
            PULL_REQUEST_TYPE_MSG,
            "gitChanges.createPullRequest rejected an oversized sessionId",
        )?;
        let form = parse_pull_request_form(&args)?;
        let (worktree_path, base_branch, _archived) = session_context(&state, &session_id).await?;
        let trust = session_trust(&state, &session_id).await?;
        let _claim = claim(&session_id)?;
        let (owner, name) = owner_repo_for(&worktree_path).await.map_err(map_gh_error)?;
        let repo = RepoRef { owner, name };
        let stack_setting_on = state.settings.lock().await.get().stacked_pull_requests;
        push(
            &session_id,
            &worktree_path,
            PushOptions {
                trust,
                ..PushOptions::default()
            },
        )
        .await
        .map_err(map_git_error)?;
        // The panel's ahead count is stale from here on, whatever `gh` does next.
        finish_mutation(&state, &session_id).await;
        let created = create_pull_request(
            &worktree_path,
            &repo,
            &PrCreateInput {
                session_id: &session_id,
                base: &base_branch,
                title: &form.title,
                body: &form.body,
                draft: form.draft,
                stack_setting_on,
                trust,
            },
        )
        .await
        .map_err(map_create_error)?;
        finish_pull_request(
            &state.session_manager.get_or_create_agent(&session_id),
            &state.app_handle,
            &session_id,
        )
        .await;
        Ok(json!({ "number": created.number, "url": created.url }))
    })
}

#[cfg(test)]
#[path = "git_changes_remote_tests.rs"]
mod tests;
