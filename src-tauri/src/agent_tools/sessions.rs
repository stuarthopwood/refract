// Read tools over the Session registry and live agents (#1858). Rust answers them itself, with no
// renderer round trip and no approval card.

use serde_json::{json, Map, Value};

use super::handoff_tool_schema;
use super::panels;
use super::router::{ToolError, INVALID_INPUT};
use super::sessions_conversations::{LIST_CONVERSATIONS, NEW_CONVERSATION, SWITCH_CONVERSATION};
use super::sessions_conversations_schema;
use super::sessions_create::{self, CREATE_SESSION};
use super::sessions_end::{
    ARCHIVE_SESSION, DELETE_SESSION, PAUSE_SESSION, RESUME_SESSION, STOP_SESSION, UNARCHIVE_SESSION,
};
use super::sessions_end_schema;
use super::sessions_update::{self, UPDATE_SESSION};
use super::MAX_RESULT_BYTES;
use crate::session::agent::SessionAgent;

pub const LIST_SESSIONS: &str = "refract_list_sessions";
pub const GET_SESSION_STATUS: &str = "refract_get_session_status";
pub const SEND_SESSION_MESSAGE: &str = "refract_send_session_message";
pub const SESSION_TOOLS: [&str; 14] = [
    LIST_SESSIONS,
    GET_SESSION_STATUS,
    SEND_SESSION_MESSAGE,
    CREATE_SESSION,
    UPDATE_SESSION,
    ARCHIVE_SESSION,
    UNARCHIVE_SESSION,
    STOP_SESSION,
    PAUSE_SESSION,
    RESUME_SESSION,
    DELETE_SESSION,
    LIST_CONVERSATIONS,
    NEW_CONVERSATION,
    SWITCH_CONVERSATION,
];

pub const UNKNOWN_PROJECT: &str = "unknown_project";
pub const NOT_FOUND: &str = "not_found";

const STOP_REASONS: [&str; 6] = [
    "not-started",
    "agent-exited",
    "start-failed",
    "worktree-missing",
    "stopped-on-request",
    "idle-timeout",
];

pub fn is_session_tool(name: &str) -> bool {
    SESSION_TOOLS.contains(&name) || name == handoff_tool_schema::REFRACT_HANDOFF
}

pub fn description(name: &str) -> &'static str {
    match name {
        LIST_SESSIONS => {
            "List the Sessions in Refract with project, branch, status and last activity. \
Archived Sessions are left out unless include_archived is true. Your own row has self: true. \
When the developer lets Sessions message their Personal Agent, its row has personal: true and no project."
        }
        GET_SESSION_STATUS => {
            "Read one Session's status (working, waiting-for-approval, idle, paused or stopped), \
why it stopped, its branch and its pull request."
        }
        SEND_SESSION_MESSAGE => {
            "Send a message to another running Session, or to the developer's Personal Agent when \
refract_list_sessions shows its row with personal: true. It arrives as a turn labelled with your \
Session's name. It is sent at once to an idle target, steered into the turn in progress when the \
target is working or waiting for approval, or held while the target is paused. A stopped Session \
is not started. The target acts on it under its own approval mode, \
and treats it as input from a peer Session, not from the developer."
        }
        CREATE_SESSION => sessions_create::description(),
        handoff_tool_schema::REFRACT_HANDOFF => handoff_tool_schema::description(),
        UPDATE_SESSION => sessions_update::description(),
        other => sessions_conversations_schema::conv_tool(other)
            .map(sessions_conversations_schema::description)
            .or_else(|| sessions_end_schema::end_tool(other).map(sessions_end_schema::description))
            .unwrap_or(""),
    }
}

pub fn parameters(name: &str) -> Value {
    match name {
        LIST_SESSIONS => json!({
            "type": "object",
            "properties": {
                "project": { "type": "string", "description": "Project id or name; omit for all projects." },
                "include_archived": { "type": "boolean", "description": "Include archived Sessions." }
            },
            "additionalProperties": false
        }),
        GET_SESSION_STATUS => json!({
            "type": "object",
            "properties": { "id": { "type": "string", "description": "Session id from refract_list_sessions." } },
            "required": ["id"],
            "additionalProperties": false
        }),
        SEND_SESSION_MESSAGE => json!({
            "type": "object",
            "properties": {
                "id": { "type": "string", "description": "Target Session id." },
                "text": { "type": "string", "description": "The message, up to 32 KB." }
            },
            "required": ["id", "text"],
            "additionalProperties": false
        }),
        CREATE_SESSION => sessions_create::parameters(),
        handoff_tool_schema::REFRACT_HANDOFF => handoff_tool_schema::parameters(),
        UPDATE_SESSION => sessions_update::parameters(),
        other => sessions_conversations_schema::conv_tool(other)
            .map(sessions_conversations_schema::parameters)
            .or_else(|| sessions_end_schema::end_tool(other).map(sessions_end_schema::parameters))
            .unwrap_or_else(|| json!({ "type": "object" })),
    }
}

/// Validates `args` against the tool's schema, which also refuses unknown keys.
pub fn check_args(tool: &str, args: &Value) -> Result<(), ToolError> {
    panels::validate(&parameters(tool), args, "arguments")
        .map_err(|m| ToolError::new(INVALID_INPUT, m))
}

/// Maps a registry summary row to the tool vocabulary and, for `stopped`, the reason.
pub fn status_of(summary: &Value) -> (&'static str, Option<&'static str>) {
    if summary["pause"].as_str() == Some("paused") {
        return ("paused", None);
    }
    match summary["status"].as_str() {
        Some("working") => ("working", None),
        Some("needs-you") => ("waiting-for-approval", None),
        Some("idle") => ("idle", None),
        _ => ("stopped", Some(stop_reason_of(summary))),
    }
}

fn stop_reason_of(summary: &Value) -> &'static str {
    let raw = summary["stopReason"].as_str();
    // With no live process the registry only knows `not-started`; a recorded stop request is the
    // more specific truth.
    if matches!(raw, None | Some("not-started"))
        && summary["stoppedOnRequestConversation"].as_str().is_some()
    {
        return "stopped-on-request";
    }
    STOP_REASONS
        .iter()
        .find(|r| Some(**r) == raw)
        .copied()
        .unwrap_or("agent-exited")
}

fn text<'a>(summary: &'a Value, key: &str) -> &'a str {
    summary[key].as_str().unwrap_or_default()
}

fn project_of(summary: &Value, repositories: &[(String, String)]) -> Value {
    let id = text(summary, "repositoryId");
    let name = repositories
        .iter()
        .find(|(repo_id, _)| repo_id == id)
        .map_or("", |(_, name)| name.as_str());
    json!({ "id": id, "name": name })
}

fn row(summary: &Value, repositories: &[(String, String)], self_id: &str) -> Value {
    let id = text(summary, "id");
    let mut row = Map::new();
    row.insert("id".into(), id.into());
    row.insert("name".into(), text(summary, "name").into());
    if is_personal_agent(summary) {
        row.insert("personal".into(), true.into());
        row.insert("project".into(), Value::Null);
    } else {
        row.insert("project".into(), project_of(summary, repositories));
    }
    row.insert("branch".into(), text(summary, "branch").into());
    row.insert("status".into(), status_of(summary).0.into());
    row.insert("archived".into(), summary["archivedAt"].is_string().into());
    row.insert(
        "lastActivityAt".into(),
        text(summary, "lastActivityAt").into(),
    );
    if id == self_id {
        row.insert("self".into(), true.into());
    }
    if let Some(parent) = summary["parentSessionId"].as_str() {
        row.insert("parentId".into(), parent.into());
    }
    if summary["hiddenAt"].is_string() {
        row.insert("hidden".into(), true.into());
    }
    Value::Object(row)
}

fn matches_project(summary: &Value, repositories: &[(String, String)], wanted: &str) -> bool {
    let repo_id = text(summary, "repositoryId");
    repo_id == wanted
        || repositories
            .iter()
            .any(|(id, name)| id == repo_id && name.eq_ignore_ascii_case(wanted))
}

/// The `refract_list_sessions` result. Rows stay newest-activity first; over the byte cap the
/// oldest rows go, never the caller's own. `personal_reachable` is the messaging switch, read by
/// the caller at call time.
pub fn list_value(
    summaries: &[Value],
    repositories: &[(String, String)],
    self_id: &str,
    project: Option<&str>,
    include_archived: bool,
    personal_reachable: bool,
) -> Result<Value, ToolError> {
    if let Some(wanted) = project {
        let known = repositories
            .iter()
            .any(|(id, name)| id == wanted || name.eq_ignore_ascii_case(wanted));
        if !known {
            return Err(ToolError::new(
                UNKNOWN_PROJECT,
                format!("{wanted} is not a Refract project id or name"),
            ));
        }
    }
    let mut chosen: Vec<&Value> = summaries
        .iter()
        .filter(|s| is_reachable(s, self_id, personal_reachable))
        .filter(|s| include_archived || !s["archivedAt"].is_string())
        .filter(|s| project.is_none_or(|p| matches_project(s, repositories, p)))
        .collect();
    chosen.sort_by(|a, b| text(b, "lastActivityAt").cmp(text(a, "lastActivityAt")));
    let total = chosen.len();
    let mut rows: Vec<Value> = chosen
        .iter()
        .map(|s| row(s, repositories, self_id))
        .collect();
    let mut truncated = false;
    while rows.len() > 1 && result(&rows, total, truncated).to_string().len() > MAX_RESULT_BYTES {
        let drop = rows.iter().rposition(|r| r["self"] != true).unwrap_or(0);
        rows.remove(drop);
        truncated = true;
    }
    Ok(result(&rows, total, truncated))
}

/// The Personal Agent is not a Project Session: the status and lifecycle tools never reach it,
/// whoever calls. Fails closed: a row whose `kind` is missing or unreadable is treated as
/// Personal, so it is hidden rather than exposed.
pub(super) fn is_personal(summary: &Value) -> bool {
    summary["kind"].as_str() != Some("project")
}

/// A row that really is the Personal Agent, unlike `is_personal`, which also catches rows whose
/// `kind` cannot be read.
pub(super) fn is_personal_agent(summary: &Value) -> bool {
    summary["kind"].as_str() == Some("personal")
}

/// Whether list and send may reach `summary`: any Project Session, and the Personal Agent while
/// the switch is on, except for the Personal Agent itself. Rows of unreadable `kind` stay hidden.
pub(super) fn is_reachable(summary: &Value, self_id: &str, personal_reachable: bool) -> bool {
    !is_personal(summary)
        || (personal_reachable && is_personal_agent(summary) && text(summary, "id") != self_id)
}

fn result(rows: &[Value], total: usize, truncated: bool) -> Value {
    let mut out = json!({ "sessions": rows, "total": total });
    if truncated {
        out["truncated"] = true.into();
    }
    out
}

/// The `refract_get_session_status` result; `pull_request` is already `{ number, url }` or null.
pub fn status_value(
    summary: &Value,
    repositories: &[(String, String)],
    pull_request: Value,
) -> Value {
    let (status, stop_reason) = status_of(summary);
    let mut out = json!({
        "id": text(summary, "id"),
        "name": text(summary, "name"),
        "project": project_of(summary, repositories),
        "status": status,
        "archived": summary["archivedAt"].is_string(),
        "hidden": summary["hiddenAt"].is_string(),
        "branch": text(summary, "branch"),
        "pullRequest": pull_request,
        "lastActivityAt": text(summary, "lastActivityAt"),
    });
    if let Some(reason) = stop_reason {
        out["stopReason"] = reason.into();
    }
    if let Some(parent) = summary["parentSessionId"].as_str() {
        out["parentId"] = parent.into();
    }
    out
}

fn repository_names(registry: &crate::store::registry::Registry) -> Vec<(String, String)> {
    registry
        .repositories
        .iter()
        .map(|r| (r.id.clone(), r.name.clone()))
        .collect()
}

pub(super) fn manager_gone() -> ToolError {
    ToolError::new(
        super::router::CANCELLED,
        "Refract is shutting down; no Session can be reached",
    )
}

/// The tool-vocabulary status of one Session from its live agent alone, so a caller that needs
/// one status does not build every Session's summary; `stopped` when no agent runs.
pub(super) async fn live_status(
    manager: &crate::session::SessionManager,
    id: &str,
) -> &'static str {
    match manager.get_agent(id) {
        Some(agent) => status_of(&agent.summary_fields().await).0,
        None => "stopped",
    }
}

pub async fn list(agent: &SessionAgent, args: &Value) -> Result<Value, ToolError> {
    check_args(LIST_SESSIONS, args)?;
    let manager = agent.tool_manager().ok_or_else(manager_gone)?;
    let repositories = repository_names(&manager.registry_snapshot().await);
    let summaries = manager.summaries().await;
    let personal_reachable = personal_reachable(&manager).await;
    list_value(
        &summaries,
        &repositories,
        agent.tool_session_id(),
        args["project"].as_str(),
        args["include_archived"].as_bool().unwrap_or(false),
        personal_reachable,
    )
}

/// The messaging switch, read per call so turning it off needs no restart.
pub(super) async fn personal_reachable(manager: &crate::session::SessionManager) -> bool {
    manager
        .settings
        .lock()
        .await
        .get()
        .personal_agent_messageable
}

pub async fn get_status(agent: &SessionAgent, args: &Value) -> Result<Value, ToolError> {
    check_args(GET_SESSION_STATUS, args)?;
    let id = args["id"].as_str().unwrap_or_default();
    if id.is_empty() {
        return Err(ToolError::new(INVALID_INPUT, "id must not be empty"));
    }
    let manager = agent.tool_manager().ok_or_else(manager_gone)?;
    let summaries = manager.summaries().await;
    let summary = find_listed(&summaries, id)?;
    let repositories = repository_names(&manager.registry_snapshot().await);
    let target = manager.get_agent(id);
    let pull_request = crate::session::readout::pull_request_link(
        target.as_deref(),
        id,
        text(summary, "worktreePath"),
        text(summary, "branch"),
    )
    .await;
    Ok(status_value(summary, &repositories, pull_request))
}

/// The row of Session `id` among the Sessions the tools reach: any Project, never the Personal Agent.
pub(super) fn find_listed<'a>(summaries: &'a [Value], id: &str) -> Result<&'a Value, ToolError> {
    summaries
        .iter()
        .find(|s| text(s, "id") == id)
        .filter(|s| !is_personal(s))
        .ok_or_else(|| ToolError::new(NOT_FOUND, format!("no Session has id {id}")))
}

#[cfg(test)]
#[path = "sessions.test.rs"]
mod tests;

#[cfg(test)]
#[path = "sessions_status.test.rs"]
mod status_tests;
