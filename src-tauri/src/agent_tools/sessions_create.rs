// `refract_create_session` (#1859): a Session makes a child Session. The checks run in the
// contract's order, the developer approves unless the caller runs in `yolo`, then the row, the
// agent and the first turn are made. The core is generic over `Host` so the races are testable.

use std::future::Future;
use std::sync::Arc;

use serde_json::{json, Value};

use super::approval;
use super::panels;
use super::parent_envelope;
use super::router::{approval_outcome, ToolError, CANCELLED, INVALID_INPUT};
use super::sessions::{live_status, manager_gone, NOT_FOUND};
use super::sessions_send::MAX_TEXT_BYTES;
use super::tree_gate;
use crate::git::worktrees::list_branches;
use crate::ipc::sessions_lifecycle::create_session_record_on_listed_base;
use crate::personas::registry::Spec;
use crate::session::agent::{PendingRequest, SessionAgent, SharedRegistry};
use crate::store::registry::Session;
use crate::store::session_tree::validate_parent;

pub const CREATE_SESSION: &str = "refract_create_session";
pub const START_FAILED: &str = "start_failed";
pub const SESSION_LIMIT: &str = "session_limit";
pub const NO_WORKTREE: &str = "no_worktree";
pub const NOT_DIRECTOR: &str = "not_director";
pub const MANAGERS_OFF: &str = "managers_off";
pub const MANAGER_CANNOT_CREATE: &str = "manager_cannot_create";
/// Live (unarchived) Sessions one Project may hold before an agent can make another (#1859).
pub const MAX_LIVE_SESSIONS: usize = 6;
const PREVIEW_CHARS: usize = 150;
const PERSONA_TASK_CHARS: usize = 200;
/// The model role a Manager starts under when the developer has set one (FR-689).
const MANAGER_ROLE: &str = "manager";

pub fn description() -> &'static str {
    "Create a child Session: its own Worktree and branch, a running agent, and your prompt as its \
first turn. Rule of thumb: a bounded report is a subagent (OMP `task`, async); the same work in \
parallel is a background agent; an own-branch, long-lived, user-visible piece of work is a child \
Session. Depth is at most 3, a parent has at most 4 live children, and a Project at most 6 live Sessions. The child reports back with \
refract_send_session_message. `parent_id` defaults to you; null makes a root Session. Unless you run \
in yolo, the developer approves first. `manager: true` makes the child a Manager: one goal or lane \
with its own branch and its own Staff (`task` subagents), reporting back to you. Only a Director may \
do it, only while Use Managers is on, and its parent is always you (`parent_id` must be omitted or \
your own id). A Manager counts as an ordinary child, so the limits above apply. A Manager cannot \
create Sessions itself (`manager_cannot_create`); it delegates to Staff."
}

pub fn parameters() -> Value {
    json!({
        "type": "object",
        "properties": {
            "prompt": { "type": "string", "description": "The child's first turn, 1 byte to 32 KB." },
            "name": { "type": "string", "description": "Session name; omit for the generated one." },
            "base_branch": { "type": "string", "description": "Branch to cut the Worktree from; omit for the Project default." },
            "role": { "type": "string", "description": "Model role; omit for the Project default. Never inherited." },
            "parent_id": { "type": ["string", "null"], "description": "Parent Session id; omit for yourself, null for a root Session." },
            "manager": { "type": "boolean", "description": "Make the child a Manager (Director only, while Use Managers is on). Its parent is you." }
        },
        "required": ["prompt"],
        "additionalProperties": false
    })
}

/// What `create` needs from the running app; a fake stands in for it in tests. The calls the
/// post-approval task makes are `Send`, because that task is spawned (see `create_with`).
pub(super) trait Host: Send + Sync + 'static {
    fn caller_id(&self) -> &str;
    fn call_id(&self) -> &str;
    fn registry(&self) -> &SharedRegistry;
    async fn is_yolo(&self) -> bool;
    /// Raises the card and waits: `Ok` only when the developer approved.
    async fn ask(&self, card: PendingRequest) -> Result<(), ToolError>;
    async fn known_roles(&self) -> Result<Vec<String>, ToolError>;
    /// Whether Settings > Sessions > Use Managers is on.
    fn managers_enabled(&self) -> impl Future<Output = bool> + Send;
    /// Whether the calling Session is in Director mode.
    fn caller_is_director(&self) -> impl Future<Output = bool> + Send;
    /// Gives a new Manager its persona; a no-op while personas are off.
    fn assign_persona(&self, id: &str, spec: &Spec) -> impl Future<Output = ()> + Send;
    /// Starts the agent, applies `role`, then sends the first turn.
    fn start(
        &self,
        id: &str,
        role: Option<&str>,
        first_turn: String,
    ) -> impl Future<Output = Result<(), ToolError>> + Send;
    fn status(&self, id: &str) -> impl Future<Output = String> + Send;
}

enum ParentArg {
    Caller,
    Root,
    Id(String),
}

struct Request {
    prompt: String,
    name: Option<String>,
    base_branch: Option<String>,
    role: Option<String>,
    parent: ParentArg,
    manager: bool,
}

fn invalid(message: impl Into<String>) -> ToolError {
    ToolError::new(INVALID_INPUT, message)
}

fn parse(args: &Value) -> Result<Request, ToolError> {
    panels::validate(&parameters(), args, "arguments").map_err(invalid)?;
    let prompt = args["prompt"].as_str().unwrap_or_default();
    if prompt.trim().is_empty() {
        return Err(invalid("prompt must not be empty"));
    }
    if prompt.len() > MAX_TEXT_BYTES {
        return Err(invalid(format!(
            "prompt is {} bytes; the limit is {MAX_TEXT_BYTES}",
            prompt.len()
        )));
    }
    let name = args["name"].as_str();
    if name.is_some_and(|n| n.trim().is_empty()) {
        return Err(invalid("name must not be empty"));
    }
    let parent = match args.get("parent_id") {
        None => ParentArg::Caller,
        Some(Value::Null) => ParentArg::Root,
        Some(Value::String(id)) => ParentArg::Id(id.clone()),
        Some(_) => return Err(invalid("parent_id must be a string or null")),
    };
    Ok(Request {
        prompt: prompt.to_string(),
        name: name.map(str::to_string),
        base_branch: args["base_branch"].as_str().map(str::to_string),
        role: args["role"].as_str().map(str::to_string),
        parent,
        manager: args["manager"].as_bool().unwrap_or(false),
    })
}

/// The parent, or `None` for a root, after the existence, archived and same-Project checks. A
/// default parent is the caller, which must not be archived either: it is the same parent.
fn resolve_parent<'a>(
    sessions: &'a [Session],
    caller: &'a Session,
    parent: &ParentArg,
) -> Result<Option<&'a Session>, ToolError> {
    let id = match parent {
        ParentArg::Root => return Ok(None),
        ParentArg::Caller => {
            if caller.archived_at.is_some() {
                return Err(invalid(format!("Session {} is archived", caller.id)));
            }
            return Ok(Some(caller));
        }
        ParentArg::Id(id) => id.as_str(),
    };
    let found = sessions
        .iter()
        .find(|s| s.id == id)
        .ok_or_else(|| ToolError::new(NOT_FOUND, format!("no Session has id {id}")))?;
    if found.is_personal() {
        return Err(no_worktree());
    }
    if found.archived_at.is_some() {
        return Err(invalid(format!("Session {id} is archived")));
    }
    if found.repository_id != caller.repository_id {
        return Err(invalid(format!("Session {id} is in another Project")));
    }
    Ok(Some(found))
}

fn tree_error(parent: &str, error: crate::store::session_tree::TreeError) -> ToolError {
    ToolError::new(
        tree_gate::error_code(error),
        format!("Session {parent} cannot take another child ({error:?})"),
    )
}

/// The Personal Agent has no Worktree, so it can neither make a child nor be one's parent.
pub(super) fn no_worktree() -> ToolError {
    ToolError::new(
        NO_WORKTREE,
        "The Personal Agent cannot create or nest Sessions: a child Session needs a Worktree, \
and the Personal Agent has none.",
    )
}

fn caller_gone() -> ToolError {
    ToolError::new(
        CANCELLED,
        "the calling Session was deleted before the new Session was made",
    )
}

/// The parent's `(name, id)` after every check that depends on the registry: the parent, the
/// tree limits and the Project cap. Run before the card and again under the gate, so a change
/// made while the card was open cannot slip through.
fn check_tree(
    sessions: &[Session],
    caller: &Session,
    request: &Request,
) -> Result<Option<(String, String)>, ToolError> {
    let parent = resolve_parent(sessions, caller, &request.parent)?;
    if let Some(parent) = parent {
        validate_parent(sessions, None, &parent.id).map_err(|e| tree_error(&parent.id, e))?;
    }
    let live = sessions
        .iter()
        .filter(|s| s.repository_id == caller.repository_id && s.archived_at.is_none())
        .count();
    if live >= MAX_LIVE_SESSIONS {
        return Err(ToolError::new(
            SESSION_LIMIT,
            format!(
                "this Project already has {live} live Sessions; the limit is {MAX_LIVE_SESSIONS}"
            ),
        ));
    }
    Ok(parent.map(|p| (p.name.clone(), p.id.clone())))
}

/// The Manager-only checks, after the caller is known: a Manager's parent is always the Director
/// that called, and only a Director may make one while Use Managers is on.
async fn check_manager_request(
    host: &impl Host,
    caller: &Session,
    request: &mut Request,
) -> Result<(), ToolError> {
    match &request.parent {
        ParentArg::Caller => {}
        ParentArg::Id(id) if *id == caller.id => request.parent = ParentArg::Caller,
        ParentArg::Id(_) | ParentArg::Root => {
            return Err(invalid(
                "a Manager's parent is always the Session that creates it; omit parent_id",
            ))
        }
    }
    check_manager_conditions(host).await
}

/// Director mode and Use Managers; checked before the card and again under the create gate, since
/// the developer can change either while the card is open.
async fn check_manager_conditions(host: &impl Host) -> Result<(), ToolError> {
    if !host.caller_is_director().await {
        return Err(ToolError::new(
            NOT_DIRECTOR,
            "only a Session in Director mode can create a Manager",
        ));
    }
    if !host.managers_enabled().await {
        return Err(ToolError::new(
            MANAGERS_OFF,
            "Use Managers is off in Settings > Sessions, so Managers cannot be created; delegate to Staff",
        ));
    }
    Ok(())
}

fn manager_cannot_create() -> ToolError {
    ToolError::new(
        MANAGER_CANNOT_CREATE,
        "a Manager cannot create Sessions; delegate to your Staff with `task` and report to your Director",
    )
}

/// The role the child starts under: the explicit one when known, else the `manager` role for a
/// Manager that has one set, else none so the Project default applies.
async fn resolve_role(host: &impl Host, request: &Request) -> Result<Option<String>, ToolError> {
    if request.role.is_none() && !request.manager {
        return Ok(None);
    }
    let roles = host.known_roles().await?;
    match &request.role {
        Some(role) if !roles.contains(role) => Err(invalid(format!("{role} is not a known role"))),
        Some(role) => Ok(Some(role.clone())),
        None => Ok(roles
            .iter()
            .any(|r| r == MANAGER_ROLE)
            .then(|| MANAGER_ROLE.to_string())),
    }
}

async fn sessions_of(host: &impl Host) -> Vec<Session> {
    host.registry().lock().await.snapshot().sessions
}

/// The text the child's first turn carries: the parent envelope (spec 001 FR-392), which the
/// transcript shows as a chip; a root Session gets the bare prompt.
pub fn first_turn(parent_id: Option<&str>, prompt: &str) -> String {
    match parent_id {
        Some(id) => parent_envelope::wrap(id, prompt),
        None => prompt.to_string(),
    }
}

/// What the post-approval task needs, all owned so the task outlives a cancelled call.
struct Commit {
    request: Request,
    repository_id: String,
    base: String,
    role: Option<String>,
}

async fn create_with<H: Host>(host: &Arc<H>, args: &Value) -> Result<Value, ToolError> {
    let mut request = parse(args)?;
    let sessions = sessions_of(&**host).await;
    let caller = sessions
        .iter()
        .find(|s| s.id == host.caller_id())
        .ok_or_else(caller_gone)?;
    if caller.manager {
        return Err(manager_cannot_create());
    }
    if caller.is_personal() {
        return Err(no_worktree());
    }
    if request.manager {
        check_manager_request(&**host, caller, &mut request).await?;
    }
    let role = resolve_role(&**host, &request).await?;
    let caller_repository_id = caller
        .repository_id
        .as_deref()
        .ok_or_else(|| ToolError::new(NOT_FOUND, "the caller has no Project"))?;
    let repository = host
        .registry()
        .lock()
        .await
        .get_repository(caller_repository_id)
        .cloned()
        .ok_or_else(|| ToolError::new(NOT_FOUND, "the caller's Project no longer exists"))?;
    let base = request
        .base_branch
        .clone()
        .unwrap_or_else(|| repository.default_branch.clone());
    let branches = list_branches(std::path::Path::new(&repository.path))
        .await
        .map_err(|e| ToolError::new(e.code.as_str(), e.message))?;
    if !branches.contains(&base) {
        return Err(invalid(format!("branch {base} does not exist")));
    }
    let parent = check_tree(&sessions, caller, &request)?;

    if !host.is_yolo().await {
        let target = parent.as_ref().map_or_else(
            || format!("{}: new root Session", repository.name),
            |(name, _)| format!("{}: new child of {name}", repository.name),
        );
        let mut details = vec![format!("Base branch: {base}")];
        if let Some(name) = &request.name {
            details.push(format!("Name: {name}"));
        }
        if request.manager {
            details.push("Type: Manager".to_string());
        }
        if let Some(role) = &role {
            details.push(format!("Role: {role}"));
        }
        details.push(START_MODE_LINE.to_string());
        details.push(preview(&request.prompt));
        host.ask(approval::session_card(
            host.call_id(),
            CREATE_SESSION,
            target,
            details,
            false,
        ))
        .await?;
    }

    // Spawned and awaited: a cancelled call (`host_tool_cancel`, shutdown) drops only this wait,
    // so the Worktree, the row and the start are never left half done.
    let commit = Commit {
        request,
        repository_id: repository.id,
        base,
        role,
    };
    tokio::spawn(commit_create(host.clone(), commit))
        .await
        .unwrap_or_else(|e| Err(ToolError::new(CANCELLED, format!("create task ended: {e}"))))
}

/// Gate, re-check, record, rename, start. The checks run again under the gate: the caller or the
/// parent may have changed, or a racing create may have taken the last slot, while the card was open.
async fn commit_create<H: Host>(host: Arc<H>, commit: Commit) -> Result<Value, ToolError> {
    let Commit {
        request,
        repository_id,
        base,
        role,
    } = commit;
    let gate = tree_gate::lock(&repository_id).await;
    let sessions = sessions_of(&*host).await;
    let caller = sessions
        .iter()
        .find(|s| s.id == host.caller_id())
        .ok_or_else(caller_gone)?;
    if caller.manager {
        return Err(manager_cannot_create());
    }
    if request.manager {
        check_manager_conditions(&*host).await?;
    }
    let parent = check_tree(&sessions, caller, &request)?;
    let parent_id = parent.as_ref().map(|(_, id)| id.clone());
    let created = create_session_record_on_listed_base(
        host.registry(),
        &repository_id,
        &base,
        parent_id.clone(),
        request.manager,
    )
    .await
    .map_err(|e| match e.code {
        "base-missing" => invalid(e.message),
        "not-found" => ToolError::new(NOT_FOUND, e.message),
        code => ToolError::new(code, e.message),
    })?;
    drop(gate);

    let (name, warning) = apply_name(host.registry(), &created, request.name.as_deref()).await;
    let turn = first_turn(parent_id.as_deref(), &request.prompt);
    if request.manager {
        let task: String = request.prompt.chars().take(PERSONA_TASK_CHARS).collect();
        let spec = Spec {
            agent: None,
            task: Some(task),
        };
        host.assign_persona(&created.id, &spec).await;
    }
    host.start(&created.id, role.as_deref(), turn)
        .await
        .map_err(|e| {
            ToolError::new(
                START_FAILED,
                format!(
                    "Session {} was created but did not start: {}",
                    created.id, e.message
                ),
            )
        })?;
    let mut out = json!({
        "id": created.id,
        "name": name,
        "branch": created.branch,
        "status": host.status(&created.id).await,
    });
    if let Some(id) = parent_id {
        out["parentId"] = id.into();
    }
    if let Some(warning) = warning {
        out["warning"] = warning.into();
    }
    Ok(out)
}

/// The Session's final name, and a warning when the requested one could not be saved: the
/// Session exists either way, so a failed rename must not fail the call or go unmentioned.
async fn apply_name(
    registry: &SharedRegistry,
    created: &Session,
    wanted: Option<&str>,
) -> (String, Option<String>) {
    let Some(wanted) = wanted else {
        return (created.name.clone(), None);
    };
    match registry
        .lock()
        .await
        .update_session_name(&created.id, wanted.to_string())
        .await
    {
        Ok(renamed) => (renamed.name, None),
        Err(e) => (
            created.name.clone(),
            Some(format!(
                "could not rename the Session to the requested name ({e:?}); it keeps the generated name {}",
                created.name
            )),
        ),
    }
}

const START_MODE_LINE: &str =
    "Starts in: the app's current approval mode (not inherited from this Session)";

/// The card's prompt line: the first characters, the total length, and "(truncated)" when cut.
fn preview(prompt: &str) -> String {
    let total = prompt.chars().count();
    match prompt.char_indices().nth(PREVIEW_CHARS) {
        Some((end, _)) => format!(
            "Prompt ({total} characters, truncated): {}…",
            &prompt[..end]
        ),
        None => format!("Prompt ({total} characters): {prompt}"),
    }
}

struct AppHost {
    agent: Arc<SessionAgent>,
    call_id: String,
    manager: Arc<crate::session::SessionManager>,
    registry: SharedRegistry,
}

impl Host for AppHost {
    fn caller_id(&self) -> &str {
        self.agent.tool_session_id()
    }
    fn call_id(&self) -> &str {
        &self.call_id
    }
    fn registry(&self) -> &SharedRegistry {
        &self.registry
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
    async fn known_roles(&self) -> Result<Vec<String>, ToolError> {
        crate::session::model::known_role_list()
            .await
            .map_err(|e| ToolError::new(e.code, e.message))
    }
    async fn managers_enabled(&self) -> bool {
        self.manager
            .settings
            .lock()
            .await
            .get()
            .director
            .use_managers
    }
    async fn caller_is_director(&self) -> bool {
        crate::session::working_mode::is_director(&self.agent).await
    }
    async fn assign_persona(&self, id: &str, spec: &Spec) {
        self.manager.assign_manager_persona(id, spec).await;
    }
    async fn start(
        &self,
        id: &str,
        role: Option<&str>,
        first_turn: String,
    ) -> Result<(), ToolError> {
        let child = self.manager.get_or_create_agent(id);
        let fail = |e: crate::session::agent::AgentError| ToolError::new(e.code, e.message);
        child.start().await.map_err(fail)?;
        if let Some(role) = role {
            let roles = self.known_roles().await?;
            crate::session::pending_selection::choose_role(&child, role, &roles)
                .await
                .map_err(fail)?;
        }
        let first_turn =
            crate::session::working_mode::decorate_first_turn(&child, first_turn).await;
        child.send_session_message(first_turn).await.map_err(fail)?;
        Ok(())
    }
    async fn status(&self, id: &str) -> String {
        live_status(&self.manager, id).await.to_string()
    }
}

pub async fn create(
    agent: &Arc<SessionAgent>,
    call_id: &str,
    args: &Value,
) -> Result<Value, ToolError> {
    let manager = agent.tool_manager().ok_or_else(manager_gone)?;
    let registry = agent.tool_registry().clone();
    let host = Arc::new(AppHost {
        agent: agent.clone(),
        call_id: call_id.to_string(),
        manager,
        registry,
    });
    create_with(&host, args).await
}

#[cfg(test)]
#[path = "sessions_create.test.rs"]
mod tests;
