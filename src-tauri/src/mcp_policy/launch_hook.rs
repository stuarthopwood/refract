// The launch hook: it runs before the omp launch arguments are built and can never block a start.

use std::path::Path;

use crate::store::registry::{Repository, Session};

use super::apply::{apply, Outcome};
use super::model::{effective, McpPolicy};
use super::ownership::Target;
use super::user_servers;

/// The policy a launch applies: the Project's override over the global default.
pub fn stored_policy(
    global: &McpPolicy,
    repositories: &[Repository],
    session: &Session,
) -> McpPolicy {
    let project = session
        .project_binding()
        .and_then(|binding| repositories.iter().find(|r| r.id == binding.repository_id))
        .and_then(|repository| repository.mcp_policy.as_ref());
    effective(global, project)
}

/// The transcript notice for an outcome that left the policy unapplied, with its level. The
/// text comes from fixed reasons, so no env value, header or token can reach it.
pub fn launch_notice(outcome: &Outcome) -> Option<(String, &'static str)> {
    match outcome {
        Outcome::Unavailable(reason) => {
            Some((format!("MCP policy not applied: {reason}."), "info"))
        }
        Outcome::Failed(reason) => Some((format!("MCP policy not applied: {reason}."), "error")),
        Outcome::Applied | Outcome::Unchanged => None,
    }
}

/// Writes or clears the Session's worktree file for `policy`. The Personal Agent has no
/// worktree and gets nothing. A refusal or failure logs a notice with no copied value.
pub async fn apply_for_launch(
    session: &Session,
    work_dir: &Path,
    data_dir: &Path,
    agent_dir: Option<&Path>,
    policy: &McpPolicy,
) -> Outcome {
    if session.is_personal() {
        return Outcome::Unchanged;
    }
    let Some(target) = Target::for_session(work_dir, data_dir, &session.id) else {
        return Outcome::Unchanged;
    };
    // The user's files only matter when something is to be written.
    let user = match (policy.changes_nothing(), agent_dir) {
        (false, Some(dir)) => user_servers::read(dir).await,
        _ => user_servers::UserServers {
            project_config_enabled: true,
            ..Default::default()
        },
    };
    let outcome = apply(&target, policy, &user).await;
    match &outcome {
        Outcome::Unavailable(reason) => log::warn!("mcp policy: unavailable: {reason}"),
        Outcome::Failed(notice) => log::warn!("mcp policy: {notice}"),
        Outcome::Applied | Outcome::Unchanged => {}
    }
    outcome
}

#[cfg(test)]
#[path = "launch_hook.test.rs"]
mod tests;
