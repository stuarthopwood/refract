// IPC for the MCP policy (#2155): read the server rows and policies, set the global default, set
// or clear a Project override. A reply holds names, flags and fixed reasons, never a command, an
// env value, a header or a token.

use serde::Serialize;
use serde_json::Value;

use super::settings::require_bool;
use super::{
    arg_str, invalid_argument, map_registry_error, AppState, Dispatcher, HandlerFuture, IpcError,
};
use crate::mcp_policy::rows::{self, ServerRow};
use crate::mcp_policy::{tool_counts, user_servers, McpPolicy};
use crate::store::settings::mcp_policy::{with_switch, Switch};

pub fn register(d: &mut Dispatcher) {
    // String literals, so scripts/check-parity.mjs can see the registrations.
    d.register("settings.getMcpPolicy", settings_mcp_policy_get);
    d.register("settings.setMcpPolicy", settings_mcp_policy_set);
    d.register(
        "settings.setMcpProjectPolicy",
        settings_mcp_policy_project_set,
    );
    d.register(
        "settings.clearMcpProjectPolicy",
        settings_mcp_policy_project_clear,
    );
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectPolicy {
    repository_id: String,
    policy: McpPolicy,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PolicyReply {
    global: McpPolicy,
    /// Every Project that holds an override.
    projects: Vec<ProjectPolicy>,
    /// Set for a Project whose repository tracks its own `.omp/mcp.json`, which makes omp ignore
    /// every switch here (FR-247).
    #[serde(skip_serializing_if = "Option::is_none")]
    unavailable_reason: Option<&'static str>,
    /// Rows for the asked Project with its effective switches, or for the global default.
    servers: Vec<ServerRow>,
}

fn to_json<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).expect("reply is always JSON-serialisable")
}

fn require_str<'a>(args: &'a [Value], index: usize, usage: &str) -> Result<&'a str, IpcError> {
    arg_str(args, index)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| invalid_argument(usage.to_string()))
}

/// A server name is a key in the stored policy, so its length and the entry count are bounded.
const MAX_SERVER_NAME: usize = 256;
const MAX_SERVERS: usize = 200;

fn require_server<'a>(args: &'a [Value], index: usize, usage: &str) -> Result<&'a str, IpcError> {
    let name = require_str(args, index, usage)?;
    if name.chars().count() > MAX_SERVER_NAME {
        return Err(invalid_argument(format!(
            "A server name is at most {MAX_SERVER_NAME} characters"
        )));
    }
    Ok(name)
}

fn check_server_count(policy: &McpPolicy) -> Result<(), IpcError> {
    if policy.servers.len() > MAX_SERVERS {
        return Err(invalid_argument(format!(
            "A policy holds at most {MAX_SERVERS} servers"
        )));
    }
    Ok(())
}

fn parse_switch(args: &[Value], index: usize, usage: &str) -> Result<(Switch, bool), IpcError> {
    let switch = arg_str(args, index)
        .and_then(Switch::from_wire)
        .ok_or_else(|| invalid_argument(usage.to_string()))?;
    let value = require_bool(args, index + 1, usage, "value")?;
    Ok((switch, value))
}

/// The reply for `project_id`'s effective switches, or the global default's. `agent_dir` is where
/// the user's own MCP files are read; a test points it at a scratch directory.
async fn build_reply(
    state: &AppState,
    project_id: Option<&str>,
    agent_dir: Option<&std::path::Path>,
    counts: &tool_counts::ToolCounts,
) -> Result<PolicyReply, IpcError> {
    let global = state.settings.lock().await.get().mcp_policy;
    let repositories = state.registry.lock().await.snapshot().repositories;
    let (project, project_path) = match project_id {
        Some(id) => {
            let repository = repositories
                .iter()
                .find(|r| r.id == id)
                .ok_or_else(|| invalid_argument(format!("Project not found: {id}")))?;
            (repository.mcp_policy.clone(), Some(repository.path.clone()))
        }
        None => (None, None),
    };
    let effective = crate::mcp_policy::effective(&global, project.as_ref());
    // A repository that tracks its own `.omp/mcp.json` makes omp ignore every switch here; git
    // failing to answer leaves the reason off rather than guessing.
    let unavailable_reason = match &project_path {
        Some(path) => crate::mcp_policy::ownership::repository_owns(std::path::Path::new(path))
            .await
            .ok()
            .filter(|owns| *owns)
            .map(|_| crate::mcp_policy::ownership::REPOSITORY_OWNS),
        None => None,
    };
    let user = match agent_dir {
        Some(dir) => user_servers::read(dir).await,
        None => user_servers::UserServers {
            project_config_enabled: true,
            ..Default::default()
        },
    };
    let projects = repositories
        .into_iter()
        .filter_map(|r| {
            Some(ProjectPolicy {
                repository_id: r.id,
                policy: r.mcp_policy?,
            })
        })
        .collect();
    Ok(PolicyReply {
        servers: rows::build(&effective, &user, counts),
        global,
        projects,
        unavailable_reason,
    })
}

/// `settings.getMcpPolicy(repositoryId?)`.
pub fn settings_mcp_policy_get(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let project_id = match args.first() {
            None | Some(Value::Null) => None,
            Some(Value::String(id)) => Some(id.as_str()),
            Some(_) => {
                return Err(invalid_argument(
                    "settings.getMcpPolicy expects (repositoryId?)",
                ))
            }
        };
        let agent_dir = crate::omp::advisor_roster::agent_dir();
        let reply = build_reply(
            &state,
            project_id,
            agent_dir.as_deref(),
            tool_counts::global(),
        )
        .await?;
        Ok(to_json(&reply))
    })
}

/// `settings.setMcpPolicy(server, 'enabled' | 'instructions', value)`: the global default.
pub fn settings_mcp_policy_set(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const USAGE: &str =
            "settings.setMcpPolicy expects (server, 'enabled' | 'instructions', value)";
        let server = require_server(&args, 0, USAGE)?;
        let (switch, value) = parse_switch(&args, 1, USAGE)?;
        let mut settings = state.settings.lock().await;
        let current = settings.get().mcp_policy;
        let next = with_switch(&current, &current, server, switch, value, false);
        check_server_count(&next)?;
        let saved = settings
            .set_mcp_policy(next)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        drop(settings);
        let saved = to_json(&saved);
        state.session_manager.emit_settings_changed(&saved);
        Ok(saved)
    })
}

/// `settings.setMcpProjectPolicy(repositoryId, server, 'enabled' | 'instructions', value)`.
pub fn settings_mcp_policy_project_set(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const USAGE: &str = "settings.setMcpProjectPolicy expects (repositoryId, server, 'enabled' | 'instructions', value)";
        let id = require_str(&args, 0, USAGE)?;
        let server = require_server(&args, 1, USAGE)?;
        let (switch, value) = parse_switch(&args, 2, USAGE)?;
        let global = state.settings.lock().await.get().mcp_policy;
        let mut registry = state.registry.lock().await;
        let existing = registry
            .snapshot()
            .repositories
            .into_iter()
            .find(|r| r.id == id)
            .and_then(|r| r.mcp_policy)
            .unwrap_or_default();
        let next = with_switch(&existing, &global, server, switch, value, true);
        check_server_count(&next)?;
        let updated = registry
            .update_repository_mcp_policy(id, Some(next))
            .await
            .map_err(map_registry_error)?;
        drop(registry);
        state.session_manager.notify_list_changed();
        Ok(to_json(&updated))
    })
}

/// `settings.clearMcpProjectPolicy(repositoryId)`: the Project follows the global default again.
pub fn settings_mcp_policy_project_clear(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = require_str(
            &args,
            0,
            "settings.clearMcpProjectPolicy expects (repositoryId)",
        )?;
        let updated = state
            .registry
            .lock()
            .await
            .update_repository_mcp_policy(id, None)
            .await
            .map_err(map_registry_error)?;
        state.session_manager.notify_list_changed();
        Ok(to_json(&updated))
    })
}

#[cfg(test)]
#[path = "settings_mcp_policy.test.rs"]
mod tests;
