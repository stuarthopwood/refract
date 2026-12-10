// Shared parts of the Session end tools: archive, unarchive, stop, pause, resume and delete.
// Argument parsing, the target guard, the approval table, and the `EndHost` the actions run on, so
// every tool refuses the same way and a fake host can stand in for the running app in tests.

use std::collections::HashSet;
use std::future::Future;
use std::sync::Arc;

use serde_json::Value;

use super::approval;
use super::panels;
use super::router::{approval_outcome, ToolError, CANCELLED, INVALID_INPUT};
use super::sessions::{manager_gone, NOT_FOUND};
use super::sessions_send::INVALID_TARGET;
use crate::ipc::sessions_lifecycle::delete_pending::ConfirmedCounts;
use crate::session::agent::{PendingRequest, SessionAgent, SharedRegistry};
use crate::store::registry::Session;
use crate::store::session_kind::personal_agent_protected_message;

pub const INVALID_STATE: &str = "invalid_state";
pub const CHILD_LIMIT: &str = "child_limit";
pub const DELETE_REFUSED: &str = "delete_refused";

pub const ARCHIVE_SESSION: &str = "refract_archive_session";
pub const UNARCHIVE_SESSION: &str = "refract_unarchive_session";
pub const STOP_SESSION: &str = "refract_stop_session";
pub const PAUSE_SESSION: &str = "refract_pause_session";
pub const RESUME_SESSION: &str = "refract_resume_session";
pub const DELETE_SESSION: &str = "refract_delete_session";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndTool {
    Archive,
    Unarchive,
    Stop,
    Pause,
    Resume,
    Delete,
}

impl EndTool {
    pub const ALL: [EndTool; 6] = [
        EndTool::Archive,
        EndTool::Unarchive,
        EndTool::Stop,
        EndTool::Pause,
        EndTool::Resume,
        EndTool::Delete,
    ];

    pub fn name(self) -> &'static str {
        match self {
            EndTool::Archive => ARCHIVE_SESSION,
            EndTool::Unarchive => UNARCHIVE_SESSION,
            EndTool::Stop => STOP_SESSION,
            EndTool::Pause => PAUSE_SESSION,
            EndTool::Resume => RESUME_SESSION,
            EndTool::Delete => DELETE_SESSION,
        }
    }

    fn verb(self) -> &'static str {
        match self {
            EndTool::Archive => "Archive",
            EndTool::Unarchive => "Unarchive",
            EndTool::Stop => "Stop",
            EndTool::Pause => "Pause",
            EndTool::Resume => "Resume",
            EndTool::Delete => "Delete",
        }
    }
}

/// The checked arguments of one end tool call.
#[derive(Debug, PartialEq, Eq)]
pub struct EndArgs {
    pub id: String,
    pub include_children: bool,
}

fn invalid(message: impl Into<String>) -> ToolError {
    ToolError::new(INVALID_INPUT, message)
}

/// `id` is a non-empty string; `include_children` is a boolean and only archive takes it. Any
/// other key is refused rather than ignored, so a typo never silently changes the scope.
pub fn parse_args(tool: EndTool, args: &Value) -> Result<EndArgs, ToolError> {
    let allowed: &[&str] = if tool == EndTool::Archive {
        &["id", "include_children"]
    } else {
        &["id"]
    };
    panels::validate_keys(args, allowed).map_err(invalid)?;
    let id = match args.get("id") {
        Some(Value::String(id)) if !id.trim().is_empty() => id.clone(),
        _ => return Err(invalid("id must be a non-empty string")),
    };
    let include_children = match args.get("include_children") {
        None => false,
        Some(Value::Bool(flag)) => *flag,
        Some(_) => return Err(invalid("include_children must be a boolean")),
    };
    Ok(EndArgs {
        id,
        include_children,
    })
}

/// Parent chain above `id`, nearest first. A loop or a parent missing from the registry ends the
/// walk, so bad data cannot spin it.
pub fn ancestors_of<'a>(sessions: &'a [Session], id: &str) -> Vec<&'a str> {
    let mut seen: HashSet<&str> = HashSet::from([id]);
    let mut found = Vec::new();
    let mut current = sessions.iter().find(|s| s.id == id);
    while let Some(parent) = current
        .and_then(|s| s.parent_session_id.as_deref())
        .and_then(|parent| sessions.iter().find(|s| s.id == parent))
    {
        if !seen.insert(parent.id.as_str()) {
            break;
        }
        found.push(parent.id.as_str());
        current = Some(parent);
    }
    found
}

/// The target row, or why the caller may not act on it: unknown or other-Project Sessions are
/// `not_found`; the caller itself, any ancestor, and the Personal Agent are `invalid_target`.
pub fn refuse_target<'a>(
    sessions: &'a [Session],
    caller: &str,
    target: &str,
) -> Result<&'a Session, ToolError> {
    let caller_row = sessions
        .iter()
        .find(|s| s.id == caller)
        .ok_or_else(|| ToolError::new(CANCELLED, "the calling Session no longer exists"))?;
    let not_found = || ToolError::new(NOT_FOUND, format!("no Session has id {target}"));
    let row = sessions
        .iter()
        .find(|s| s.id == target)
        .ok_or_else(not_found)?;
    if row.is_personal() {
        return Err(ToolError::new(
            INVALID_TARGET,
            personal_agent_protected_message(&row.name, "changed with this tool"),
        ));
    }
    if row.repository_id != caller_row.repository_id {
        return Err(not_found());
    }
    if row.id == caller {
        return Err(ToolError::new(
            INVALID_TARGET,
            "a Session cannot do this to itself; the developer can do it by hand",
        ));
    }
    if ancestors_of(sessions, caller).contains(&target) {
        return Err(ToolError::new(
            INVALID_TARGET,
            "the target is an ancestor of the calling Session; the developer can do it by hand",
        ));
    }
    Ok(row)
}

/// Archive and stop ask unless `yolo`; pause, resume and unarchive also skip the card inside the
/// caller's own tree. Delete skips it only for a clean Session in the own tree, in every approval
/// mode: yolo never lets an agent delete outside its tree or a worktree holding work (#2822).
pub fn needs_card(tool: EndTool, inside_own_tree: bool, worktree_clean: bool, yolo: bool) -> bool {
    match tool {
        EndTool::Delete => !(inside_own_tree && worktree_clean),
        EndTool::Archive | EndTool::Stop => !yolo,
        EndTool::Pause | EndTool::Resume | EndTool::Unarchive => !yolo && !inside_own_tree,
    }
}

/// Clean only when the counts were read and both are zero; an unreadable repository is not clean.
pub fn counts_are_clean(counts: Option<ConfirmedCounts>) -> bool {
    counts.is_some_and(|c| c.uncommitted == 0 && c.unpushed == 0)
}

/// How one Session reads on a card. The agent picks the name and branch, so the id and the
/// id-derived relationship come with them and a lookalike cannot pass for another Session.
pub struct CardLabel {
    pub short_id: String,
    pub name: String,
    pub context: Option<String>,
    pub inside_own_tree: bool,
}

impl CardLabel {
    /// The id leads, so a long name cannot clip it off the line.
    fn headline(&self) -> String {
        format!("{} {}", self.short_id, self.name)
    }

    /// Derived from ids alone, so the agent cannot word it.
    fn relationship(&self) -> &'static str {
        if self.inside_own_tree {
            "Below the calling Session"
        } else {
            "Outside this Session's tree"
        }
    }

    fn cascade_line(&self) -> String {
        format!("{} ({})", self.headline(), self.relationship())
    }
}

const SHORT_ID_CHARS: usize = 8;

/// A label per id, in order: the parent's name when there is one, else the branch. `inside` says
/// per id whether the Session sits in the caller's own tree, computed once by the caller's plan.
pub fn labels_for(sessions: &[Session], ids: &[String], inside: &[bool]) -> Vec<CardLabel> {
    debug_assert_eq!(ids.len(), inside.len());
    ids.iter()
        .zip(inside)
        .map(|(id, &inside_own_tree)| {
            let row = sessions.iter().find(|s| s.id == *id);
            let parent = row
                .and_then(|s| s.parent_session_id.as_deref())
                .and_then(|parent| sessions.iter().find(|s| s.id == parent));
            let context = match (parent, row.and_then(|s| s.branch.as_deref())) {
                (Some(parent), _) => Some(format!("Child of {}", parent.name)),
                (None, Some(branch)) => Some(format!("Branch {branch}")),
                (None, None) => None,
            };
            CardLabel {
                short_id: id.chars().take(SHORT_ID_CHARS).collect(),
                name: row.map_or_else(|| id.clone(), |s| s.name.clone()),
                context,
                inside_own_tree,
            }
        })
        .collect()
}

/// The loss a Delete card names; a clean worktree has nothing to say.
fn loss_line(counts: ConfirmedCounts) -> Option<String> {
    let plural = |n: i64, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let parts: Vec<String> = [
        (counts.uncommitted, "uncommitted file", "uncommitted files"),
        (counts.unpushed, "unpushed commit", "unpushed commits"),
    ]
    .into_iter()
    .filter(|(n, ..)| *n > 0)
    .map(|(n, one, many)| plural(n, one, many))
    .collect();
    (!parts.is_empty()).then(|| format!("Deleting loses {}.", parts.join(" and ")))
}

/// The card for one call. `labels` is every Session the call acts on (target first); `reroots` is
/// true when a delete leaves live children behind; `lost` is what a delete would lose.
pub fn card_for(
    tool: EndTool,
    call_id: &str,
    labels: &[CardLabel],
    reroots: bool,
    lost: Option<ConfirmedCounts>,
) -> PendingRequest {
    let first = labels.first().map(CardLabel::headline).unwrap_or_default();
    let mut context: Vec<String> = labels
        .first()
        .map(|l| l.relationship().to_string())
        .into_iter()
        .collect();
    context.extend(labels.first().and_then(|l| l.context.clone()));
    let (title, details) = match tool {
        EndTool::Archive if labels.len() > 1 => (
            format!("Archive {} Sessions", labels.len()),
            labels.iter().map(CardLabel::cascade_line).collect(),
        ),
        EndTool::Delete => {
            let mut lines = context;
            match lost {
                Some(counts) => lines.extend(loss_line(counts)),
                None => lines.push(
                    "Refract could not read the worktree, so it cannot say what Delete would lose."
                        .to_string(),
                ),
            }
            lines.push("Its worktree and Conversations are removed.".to_string());
            if reroots {
                lines.push("Live child Sessions become root Sessions.".to_string());
            }
            (format!("Delete Session {first}"), lines)
        }
        other => (format!("{} Session {first}", other.verb()), context),
    };
    // Every Delete card is raised only where `needs_card` refuses the quiet path.
    approval::session_card(
        call_id,
        tool.name(),
        title,
        details,
        tool == EndTool::Delete,
    )
}

/// What the end tools need from the running app; a fake stands in for it in tests. The calls the
/// post-approval task makes return `Send` futures, because that task is spawned.
pub(super) trait EndHost: Send + Sync + 'static {
    fn caller_id(&self) -> &str;
    fn call_id(&self) -> &str;
    fn registry(&self) -> &SharedRegistry;
    fn is_deleting(&self, id: &str) -> bool;
    fn is_yolo(&self) -> impl Future<Output = bool> + Send;
    /// Raises the card and waits: `Ok` only when the developer approved.
    fn ask(&self, card: PendingRequest) -> impl Future<Output = Result<(), ToolError>> + Send;
    /// A live agent with a process or a non-stopped status; pause state is not folded in.
    fn is_running(&self, id: &str) -> impl Future<Output = bool> + Send;
    /// Held messages are kept: true while paused and while the turn is still finishing (pausing).
    fn is_paused(&self, id: &str) -> impl Future<Output = bool> + Send;
    fn archive(&self, id: &str) -> impl Future<Output = Result<(), ToolError>> + Send;
    /// Stops the agent's process if any; archive does this before it patches the registry.
    fn shutdown(&self, id: &str) -> impl Future<Output = ()> + Send;
    fn restore(&self, id: &str) -> impl Future<Output = Result<(), ToolError>> + Send;
    fn stop(&self, id: &str) -> impl Future<Output = Result<(), ToolError>> + Send;
    fn pause(&self, id: &str) -> impl Future<Output = Result<(), ToolError>> + Send;
    fn resume(&self, id: &str) -> impl Future<Output = Result<(), ToolError>> + Send;
    /// The Delete refusals, without claiming the removal, so they run before the card.
    fn delete_precheck(&self, id: &str) -> impl Future<Output = Result<(), ToolError>> + Send;
    /// What the target's worktree holds now: the counts the card shows and the delete is held to.
    fn delete_counts(
        &self,
        id: &str,
    ) -> impl Future<Output = Result<ConfirmedCounts, ToolError>> + Send;
    fn delete(
        &self,
        id: &str,
        shown: ConfirmedCounts,
    ) -> impl Future<Output = Result<(), ToolError>> + Send;
}

/// The running app behind `EndHost`: the IPC cores for the registry actions, the agent for pause.
pub(super) struct AppEndHost {
    agent: Arc<SessionAgent>,
    call_id: String,
    manager: Arc<crate::session::SessionManager>,
    registry: SharedRegistry,
    state: crate::ipc::AppState,
}

impl AppEndHost {
    pub(super) fn new(agent: &Arc<SessionAgent>, call_id: &str) -> Result<Self, ToolError> {
        let manager = agent.tool_manager().ok_or_else(manager_gone)?;
        let state = agent.tool_app_state().ok_or_else(manager_gone)?;
        Ok(Self {
            agent: agent.clone(),
            call_id: call_id.to_string(),
            manager,
            registry: agent.tool_registry().clone(),
            state,
        })
    }

    fn target_agent(&self, id: &str) -> Result<Arc<SessionAgent>, ToolError> {
        self.manager.get_agent(id).ok_or_else(|| {
            ToolError::new(
                super::sessions_send::SESSION_NOT_RUNNING,
                "the target Session is stopped",
            )
        })
    }
}

/// A Session counts as running with a live process or any status but stopped; a stopped agent that
/// only holds queued messages does not, so stop, pause and resume leave it alone.
fn counts_as_running(status: crate::session::agent::SessionStatus, has_process: bool) -> bool {
    status != crate::session::agent::SessionStatus::Stopped || has_process
}

pub(super) fn ipc_error(error: crate::ipc::IpcError) -> ToolError {
    let code = if error.code == "not-found" {
        NOT_FOUND
    } else {
        error.code
    };
    ToolError::new(code, error.message)
}

/// Delete refusals keep the Delete flow's text; a missing Session and a removal already running
/// use the contract's own codes.
fn delete_error(error: crate::ipc::IpcError) -> ToolError {
    match error.code {
        "not-found" => ipc_error(error),
        crate::ipc::sessions_lifecycle::delete_in_flight::ALREADY_DELETING => {
            ToolError::new(INVALID_STATE, error.message)
        }
        _ => ToolError::new(DELETE_REFUSED, error.message),
    }
}

/// An unarchive into a full parent gets the contract's own code; the rest map like any IPC error.
fn restore_error(error: crate::ipc::IpcError) -> ToolError {
    match error.code {
        "child-limit" => ToolError::new(CHILD_LIMIT, error.message),
        _ => ipc_error(error),
    }
}

impl EndHost for AppEndHost {
    fn caller_id(&self) -> &str {
        self.agent.tool_session_id()
    }
    fn call_id(&self) -> &str {
        &self.call_id
    }
    fn registry(&self) -> &SharedRegistry {
        &self.registry
    }
    fn is_deleting(&self, id: &str) -> bool {
        crate::ipc::sessions_lifecycle::delete_in_flight::is_deleting(id)
    }
    async fn is_yolo(&self) -> bool {
        self.agent.tool_is_yolo().await
    }
    async fn ask(&self, card: PendingRequest) -> Result<(), ToolError> {
        let rx = self
            .agent
            .tool_router()
            .wait_for(&approval::request_id(&self.call_id));
        self.agent.tool_raise_approval(card).await;
        approval_outcome(rx.await.ok())
    }
    async fn is_running(&self, id: &str) -> bool {
        match self.manager.get_agent(id) {
            Some(agent) => {
                counts_as_running(agent.status().await, agent.tool_process().await.is_some())
            }
            None => false,
        }
    }
    async fn is_paused(&self, id: &str) -> bool {
        match self.manager.get_agent(id) {
            Some(agent) => agent.is_paused().await,
            None => false,
        }
    }
    async fn shutdown(&self, id: &str) {
        if let Some(agent) = self.manager.get_agent(id) {
            agent.shutdown().await;
        }
    }
    async fn archive(&self, id: &str) -> Result<(), ToolError> {
        crate::ipc::sessions_lifecycle::archive_core::archive_core(&self.state, id, None)
            .await
            .map_err(ipc_error)
    }
    async fn restore(&self, id: &str) -> Result<(), ToolError> {
        crate::ipc::sessions_lifecycle::archive_core::restore_core(&self.state, id)
            .await
            .map_err(restore_error)
    }
    async fn stop(&self, id: &str) -> Result<(), ToolError> {
        crate::ipc::sessions_agent::stop_core::stop_core(&self.state, id)
            .await
            .map_err(ipc_error)
    }
    async fn pause(&self, id: &str) -> Result<(), ToolError> {
        let agent = self.target_agent(id)?;
        agent
            .pause()
            .await
            .map(|_| ())
            .map_err(|e| ToolError::new(e.code, e.message))
    }
    async fn resume(&self, id: &str) -> Result<(), ToolError> {
        let agent = self.target_agent(id)?;
        agent
            .resume()
            .await
            .map(|_| ())
            .map_err(|e| ToolError::new(e.code, e.message))
    }
    async fn delete_precheck(&self, id: &str) -> Result<(), ToolError> {
        crate::ipc::sessions_lifecycle::delete_core::delete_precheck(&self.state, id)
            .await
            .map(|_| ())
            .map_err(delete_error)
    }
    async fn delete_counts(&self, id: &str) -> Result<ConfirmedCounts, ToolError> {
        crate::ipc::sessions_lifecycle::delete_core::delete_counts(&self.state, id)
            .await
            .map_err(delete_error)
    }
    async fn delete(&self, id: &str, shown: ConfirmedCounts) -> Result<(), ToolError> {
        crate::ipc::sessions_lifecycle::delete_core::delete_core(&self.state, id, Some(shown))
            .await
            .map_err(delete_error)
    }
}

#[cfg(test)]
#[path = "sessions_end.test.rs"]
pub(super) mod tests;

#[cfg(test)]
#[path = "sessions_end_hooks.test.rs"]
pub(super) mod hooks;
