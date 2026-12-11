// `repositories.pullOrigin` (#2717): the Project title menu's "Pull from origin". It fast-forwards
// the Project's main checkout from `origin`; the git work lives in `git::pull_origin`.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use crate::git::pull_origin::{pull_origin, PullOutcome, PullRefusal};
use crate::session::SessionStatus;
use crate::store::registry::{same_path, Repository, Session};

use super::sessions_sync::is_turn_running;
use super::{
    arg_str, invalid_argument, map_git_error, not_found, AppState, Dispatcher, HandlerFuture,
};

pub fn register(d: &mut Dispatcher) {
    d.register("repositories.pullOrigin", repositories_pull_origin);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Reason {
    Dirty,
    Detached,
    NoUpstream,
    Diverged,
    SessionWorking,
    NoOrigin,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
enum PullOriginResult {
    Pulled { branch: String, commits: u32 },
    UpToDate { branch: String },
    Refused { reason: Reason, message: String },
}

impl Reason {
    fn message(self) -> &'static str {
        match self {
            Self::Dirty => {
                "This Project has uncommitted changes. Commit or stash them, then pull again."
            }
            Self::Detached => {
                "This Project's folder is not on a branch. Switch to a branch, then pull again."
            }
            Self::NoUpstream => {
                "This branch has no upstream on origin. Push it or set its upstream, then try again."
            }
            Self::Diverged => {
                "This branch has commits that origin doesn't have. Pull or rebase it in a terminal, then try again."
            }
            Self::SessionWorking => {
                "A Session is working in this Project's folder. Wait for it to finish, then pull again."
            }
            Self::NoOrigin => "This Project has no origin remote.",
        }
    }

    fn refused(self) -> PullOriginResult {
        PullOriginResult::Refused {
            reason: self,
            message: self.message().to_string(),
        }
    }
}

impl From<PullRefusal> for Reason {
    fn from(refusal: PullRefusal) -> Self {
        match refusal {
            PullRefusal::NoOrigin => Self::NoOrigin,
            PullRefusal::Detached => Self::Detached,
            PullRefusal::Dirty => Self::Dirty,
            PullRefusal::NoUpstream => Self::NoUpstream,
            PullRefusal::Diverged => Self::Diverged,
        }
    }
}

impl From<PullOutcome> for PullOriginResult {
    fn from(outcome: PullOutcome) -> Self {
        match outcome {
            PullOutcome::Pulled { branch, commits } => Self::Pulled { branch, commits },
            PullOutcome::UpToDate { branch } => Self::UpToDate { branch },
            PullOutcome::Refused(refusal) => Reason::from(refusal).refused(),
        }
    }
}

/// Ids of the Sessions whose working folder is the Project's own folder (not a worktree).
fn sessions_in_main_checkout(sessions: &[Session], repository_path: &str) -> Vec<String> {
    sessions
        .iter()
        .filter(|session| {
            session
                .project_binding()
                .is_some_and(|binding| same_path(binding.worktree_path, repository_path))
        })
        .map(|session| session.id.clone())
        .collect()
}

/// True when any Session in the Project's own folder has a turn running; `status_of` is `None`
/// for a Session with no live agent, which counts as idle.
fn session_working_in_main_checkout(
    sessions: &[Session],
    repository_path: &str,
    status_of: impl Fn(&str) -> Option<SessionStatus>,
) -> bool {
    sessions_in_main_checkout(sessions, repository_path)
        .iter()
        .any(|id| status_of(id).is_some_and(is_turn_running))
}

async fn main_checkout_session_working(state: &AppState, repository: &Repository) -> bool {
    let candidates = {
        let registry = state.registry.lock().await;
        sessions_in_main_checkout(registry.sessions(), &repository.path)
    };
    let mut statuses = HashMap::new();
    for id in candidates {
        if let Some(agent) = state.session_manager.get_agent(&id) {
            statuses.insert(id, agent.status().await);
        }
    }
    let registry = state.registry.lock().await;
    session_working_in_main_checkout(registry.sessions(), &repository.path, |id| {
        statuses.get(id).copied()
    })
}

pub fn repositories_pull_origin(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = arg_str(&args, 0)
            .ok_or_else(|| invalid_argument("repositories.pullOrigin expects a repositoryId"))?;
        let repository = state
            .registry
            .lock()
            .await
            .get_repository(id)
            .cloned()
            .ok_or_else(|| not_found(format!("Repository not found: {id}")))?;
        let result = if main_checkout_session_working(&state, &repository).await {
            Reason::SessionWorking.refused()
        } else {
            pull_origin(
                &repository.id,
                Path::new(&repository.path),
                repository.repo_trust(false),
            )
            .await
            .map_err(map_git_error)?
            .into()
        };
        Ok(serde_json::to_value(&result).expect("PullOriginResult is always JSON-serialisable"))
    })
}

#[cfg(test)]
#[path = "repositories_pull_tests.rs"]
mod tests;
