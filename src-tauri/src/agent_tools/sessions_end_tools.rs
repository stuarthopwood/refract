// The six Session end tools on `EndHost`. Order of checks: arguments, target refusal, state, card,
// then a re-check under the Project's tree gate before anything is changed, because the tree can
// move while the card is open.

use std::sync::Arc;

use serde_json::{json, Value};

use super::router::{ToolError, CANCELLED};
use super::sessions::NOT_FOUND;
use super::sessions_end::{
    card_for, counts_are_clean, labels_for, needs_card, parse_args, refuse_target, AppEndHost,
    EndHost, EndTool, CHILD_LIMIT, DELETE_REFUSED, INVALID_STATE,
};
use super::sessions_send::SESSION_NOT_RUNNING;
use super::tree_gate;
use crate::ipc::sessions_lifecycle::delete_pending::ConfirmedCounts;
use crate::session::agent::SessionAgent;
use crate::store::registry::Session;
use crate::store::session_tree::{archive_subtree_ids, live_children, MAX_LIVE_CHILDREN};

/// What a call acts on: the target first, then any cascaded descendants, and whether each sits in
/// the caller's own tree. A rename while the card is open changes none of it.
#[derive(PartialEq, Eq)]
struct Plan {
    ids: Vec<String>,
    inside: Vec<bool>,
    reroots: bool,
}

impl Plan {
    fn target_inside(&self) -> bool {
        self.inside[0]
    }
}

/// Runs one end tool for the calling Session; the router calls this for all six names.
pub async fn run(
    agent: &Arc<SessionAgent>,
    call_id: &str,
    tool: EndTool,
    args: &Value,
) -> Result<Value, ToolError> {
    let host = Arc::new(AppEndHost::new(agent, call_id)?);
    run_with(&host, tool, args).await
}

async fn sessions_of(host: &impl EndHost) -> Vec<Session> {
    host.registry().lock().await.snapshot().sessions
}

fn invalid_state(message: impl Into<String>) -> ToolError {
    ToolError::new(INVALID_STATE, message)
}

fn not_running() -> ToolError {
    ToolError::new(SESSION_NOT_RUNNING, "the target Session is stopped")
}

fn partial_cascade(error: ToolError, archived: &[String]) -> ToolError {
    if archived.is_empty() {
        return error;
    }
    ToolError::new(
        &error.code,
        format!(
            "{}; already archived: {}",
            error.message,
            archived.join(", ")
        ),
    )
}

/// The state refusals and the set of Sessions the call acts on.
async fn plan_for<H: EndHost>(
    host: &H,
    tool: EndTool,
    sessions: &[Session],
    target: &Session,
    include_children: bool,
) -> Result<Plan, ToolError> {
    if host.is_deleting(&target.id) {
        return Err(invalid_state("the target Session is being deleted"));
    }
    let mut ids = vec![target.id.clone()];
    let mut reroots = false;
    match tool {
        EndTool::Archive => {
            if target.archived_at.is_some() {
                return Err(invalid_state("the target Session is already archived"));
            }
            if include_children {
                // Target first for the card and the result; the archive loop walks it in reverse.
                ids = archive_subtree_ids(sessions, &target.id);
                ids.reverse();
                if let Some(id) = ids.iter().find(|id| host.is_deleting(id)) {
                    return Err(invalid_state(format!(
                        "Session {id} below the target is being deleted"
                    )));
                }
            }
        }
        EndTool::Unarchive => {
            if target.archived_at.is_none() {
                return Err(invalid_state("the target Session is not archived"));
            }
            let full = target
                .parent_session_id
                .as_deref()
                .is_some_and(|parent| live_children(sessions, parent).count() >= MAX_LIVE_CHILDREN);
            if full {
                // Same code restore_core gives, raised before the card so nobody approves a doomed call.
                return Err(ToolError::new(
                    CHILD_LIMIT,
                    format!("the parent has {MAX_LIVE_CHILDREN} live children"),
                ));
            }
        }
        EndTool::Stop => {
            if !host.is_running(&target.id).await {
                return Err(not_running());
            }
        }
        EndTool::Pause | EndTool::Resume => {
            if !host.is_running(&target.id).await {
                return Err(not_running());
            }
            let paused = host.is_paused(&target.id).await;
            if tool == EndTool::Pause && paused {
                return Err(invalid_state("the target Session is already paused"));
            }
            if tool == EndTool::Resume && !paused {
                return Err(invalid_state("the target Session is not paused"));
            }
        }
        EndTool::Delete => reroots = live_children(sessions, &target.id).next().is_some(),
    }
    let inside = ids
        .iter()
        .map(|id| tree_gate::inside_own_tree(sessions, host.caller_id(), id, None))
        .collect();
    Ok(Plan {
        ids,
        inside,
        reroots,
    })
}

async fn run_with<H: EndHost>(
    host: &Arc<H>,
    tool: EndTool,
    args: &Value,
) -> Result<Value, ToolError> {
    let parsed = parse_args(tool, args)?;
    let sessions = sessions_of(&**host).await;
    let target = refuse_target(&sessions, host.caller_id(), &parsed.id)?;
    let repository_id = target
        .repository_id
        .clone()
        .ok_or_else(|| ToolError::new(NOT_FOUND, format!("no Session has id {}", parsed.id)))?;
    let plan = plan_for(&**host, tool, &sessions, target, parsed.include_children).await?;
    // Read once, before the card: the developer approves exactly these counts, and the delete
    // refuses if the worktree holds more by then.
    let mut counts = None;
    if tool == EndTool::Delete {
        // Before the card, so a refusal never asks the developer about something that cannot run.
        host.delete_precheck(&parsed.id).await?;
        // An unreadable repository counts as dirty: the card is raised and the delete is later
        // refused for want of shown counts. Other errors end the call without a card.
        counts = read_counts(&**host, &parsed.id).await?;
    }
    let asked = needs_card(
        tool,
        plan.target_inside(),
        counts_are_clean(counts),
        host.is_yolo().await,
    );
    if asked {
        let labels = labels_for(&sessions, &plan.ids, &plan.inside);
        host.ask(card_for(
            tool,
            host.call_id(),
            &labels,
            plan.reroots,
            counts,
        ))
        .await?;
    }
    // Spawned and awaited: a cancelled call drops only this wait, so a cascade is never left
    // half done by the caller going away.
    let task = commit(
        host.clone(),
        tool,
        parsed.id,
        parsed.include_children,
        repository_id,
        plan,
        Approval { asked, counts },
    );
    tokio::spawn(task)
        .await
        .unwrap_or_else(|e| Err(ToolError::new(CANCELLED, format!("end task ended: {e}"))))
}

/// Why a re-check refused: the plan moved under the call, or a rule now refuses it.
enum Recheck {
    Changed(&'static str),
    Refused(ToolError),
}

impl From<ToolError> for Recheck {
    fn from(error: ToolError) -> Self {
        Recheck::Refused(error)
    }
}

const STOPPED_NOTE: &str = "the agents had already been stopped";

/// `stopped` is set once the cascade's agents are down, so nothing is claimed as unchanged.
fn changed(what: &str, stopped: bool) -> ToolError {
    let outcome = if stopped {
        format!("{STOPPED_NOTE}, call again")
    } else {
        "nothing was changed, call again".to_string()
    };
    ToolError::new(
        CANCELLED,
        format!("{what} while the approval was open; {outcome}"),
    )
}

/// The checks that must hold again once the card is answered and the gate is held. `Err` means
/// nothing was changed by this call, unless `stopped`: the cascade's agents are already down.
async fn recheck<H: EndHost>(
    host: &H,
    tool: EndTool,
    id: &str,
    include_children: bool,
    approved: &Plan,
    asked: bool,
    stopped: bool,
) -> Result<(), ToolError> {
    let outcome = recheck_plan(host, tool, id, include_children, approved, asked).await;
    outcome.map_err(|failure| match failure {
        Recheck::Changed(what) => changed(what, stopped),
        Recheck::Refused(e) if stopped => {
            ToolError::new(&e.code, format!("{} ({STOPPED_NOTE})", e.message))
        }
        Recheck::Refused(e) => e,
    })
}

async fn recheck_plan<H: EndHost>(
    host: &H,
    tool: EndTool,
    id: &str,
    include_children: bool,
    approved: &Plan,
    asked: bool,
) -> Result<(), Recheck> {
    let sessions = sessions_of(host).await;
    let target = refuse_target(&sessions, host.caller_id(), id).map_err(gone_or_refused)?;
    let now = plan_for(host, tool, &sessions, target, include_children).await?;
    if now != *approved {
        return Err(Recheck::Changed("the Sessions this call acts on changed"));
    }
    // No card was shown because the target was in the own tree (and, for Delete, its worktree was
    // clean); if either changed, the developer never saw this change, so it is refused.
    if !asked {
        let clean = if tool == EndTool::Delete {
            // Re-read here, not left to the settle step: this refuses before the cascade stops
            // any agent, which the later check cannot.
            let counts = read_counts(host, id).await.map_err(gone_or_refused)?;
            counts_are_clean(counts)
        } else {
            false
        };
        if needs_card(tool, now.target_inside(), clean, host.is_yolo().await) {
            return Err(Recheck::Changed(
                "the Session left your own tree or its worktree holds work",
            ));
        }
    }
    Ok(())
}

fn gone_or_refused(e: ToolError) -> Recheck {
    match e.code.as_str() {
        NOT_FOUND => Recheck::Changed("the target Session was removed"),
        _ => Recheck::Refused(e),
    }
}

/// The worktree counts, or `None` when the repository cannot be read: that counts as dirty, so the
/// card is raised. Any other error (a missing or already-deleting Session) is the call's own
/// answer and must not be turned into a card.
async fn read_counts<H: EndHost>(host: &H, id: &str) -> Result<Option<ConfirmedCounts>, ToolError> {
    match host.delete_counts(id).await {
        Ok(counts) => Ok(Some(counts)),
        Err(e) if e.code == DELETE_REFUSED => Ok(None),
        Err(e) => Err(e),
    }
}

/// Stops every running member's agent at once, so the cascade waits for the slowest shutdown
/// instead of the sum of them.
async fn shut_down_running<H: EndHost>(host: &Arc<H>, ids: &[String]) {
    let mut shutdowns = tokio::task::JoinSet::new();
    for id in ids {
        if host.is_running(id).await {
            let (host, id) = (host.clone(), id.clone());
            shutdowns.spawn(async move { host.shutdown(&id).await });
        }
    }
    while let Some(joined) = shutdowns.join_next().await {
        if let Err(error) = joined {
            // Fixed text: a panic payload could carry Session data.
            log::warn!(
                "agent tools: a Session shutdown task ended abnormally (panicked: {})",
                error.is_panic()
            );
        }
    }
}

/// The archive cascade. Agents stop outside the tree gate, which blocks every tree change in
/// the Project; only the registry patches, deepest first, run under it.
async fn archive_members<H: EndHost>(
    host: &Arc<H>,
    tool: EndTool,
    id: &str,
    include_children: bool,
    repository_id: &str,
    approved: &Plan,
    asked: bool,
) -> Result<Value, ToolError> {
    shut_down_running(host, &approved.ids).await;
    let _gate = tree_gate::lock(repository_id).await;
    // The tree can move while the agents stop, so the plan is checked again before any patch.
    recheck(&**host, tool, id, include_children, approved, asked, true).await?;
    let mut archived = Vec::new();
    // Deepest first, so a parent is never archived above a live child mid-way.
    for member in approved.ids.iter().rev() {
        host.archive(member)
            .await
            .map_err(|e| partial_cascade(e, &archived))?;
        archived.push(member.clone());
    }
    Ok(json!({ "outcome": "archived", "ids": approved.ids }))
}

/// How the call was approved: whether a card was shown, and the delete counts it named.
#[derive(Clone, Copy)]
struct Approval {
    asked: bool,
    counts: Option<ConfirmedCounts>,
}

/// The actions after approval, behind the Project's tree gate.
async fn commit<H: EndHost>(
    host: Arc<H>,
    tool: EndTool,
    id: String,
    include_children: bool,
    repository_id: String,
    approved: Plan,
    approval: Approval,
) -> Result<Value, ToolError> {
    let asked = approval.asked;
    let gate = tree_gate::lock(&repository_id).await;
    recheck(&*host, tool, &id, include_children, &approved, asked, false).await?;
    if tool == EndTool::Archive {
        // Released: stopping agents is slow, and the cascade takes the gate back for the patches.
        drop(gate);
        return archive_members(
            &host,
            tool,
            &id,
            include_children,
            &repository_id,
            &approved,
            asked,
        )
        .await;
    }
    // Released before the action: restore takes the gate itself, and the others run long and
    // change no tree links.
    drop(gate);
    let outcome = match tool {
        EndTool::Unarchive => host.restore(&id).await.map(|()| "unarchived"),
        EndTool::Stop => host.stop(&id).await.map(|()| "stopped"),
        EndTool::Pause => host.pause(&id).await.map(|()| "paused"),
        EndTool::Resume => host.resume(&id).await.map(|()| "resumed"),
        EndTool::Delete => {
            let shown = approval.counts.ok_or_else(|| {
                ToolError::new(
                    DELETE_REFUSED,
                    "Refract could not tell what this worktree holds, so an agent cannot delete it. Ask the developer to delete the Session from the Session list.",
                )
            })?;
            host.delete(&id, shown).await.map(|()| "deleting")
        }
        EndTool::Archive => unreachable!("archive returned above"),
    }?;
    Ok(json!({ "outcome": outcome, "id": id }))
}

#[cfg(test)]
#[path = "sessions_end_tools.test.rs"]
mod tests;

#[cfg(test)]
#[path = "sessions_end_cascade.test.rs"]
mod cascade_tests;

#[cfg(test)]
#[path = "sessions_end_delete.test.rs"]
mod delete_tests;
