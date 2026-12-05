// Director launches deny the developer's MCP tools by exact name. omp connects MCP servers after it
// is ready, so a Project's tool names are only known from a launch that has already run. A launch
// that finds a name its overlay did not cover holds the first prompt, waits for the servers to join,
// and relaunches once with the names it saw.

use std::collections::BTreeSet;
use std::future::Future;
use std::path::Path;
use std::time::Duration;

use serde_json::json;
use tokio::time::Instant;

use crate::omp::director_overlay::{denied, mcp_names, remember, remembered, Deny};
use crate::omp::director_tools::ToolProfile;
use crate::omp::process::{OmpProcess, OmpProcessOptions};
use crate::session::agent::{AgentError, PendingRequest, SessionAgent};
use crate::store::registry::Session;

/// How long a launch waits for omp's MCP servers to join before it goes with what it has.
const JOIN_CEILING: Duration = Duration::from_secs(20);
const POLL_EVERY: Duration = Duration::from_millis(500);
const STATE_TIMEOUT_MS: u64 = 10_000;
/// Covers the process coming back up after the first launch is stopped.
const RELAUNCH_MARGIN: Duration = Duration::from_secs(15);

/// How long a send or a mode switch waits for a Director launch to settle and, if it missed a name, to
/// relaunch: a settle poll that is still in flight at the ceiling, the old process's stop, and the new
/// process's start. Derived so that lengthening any of them lengthens the wait.
pub(super) const RELAUNCH_WAIT: Duration = JOIN_CEILING
    .saturating_add(Duration::from_millis(STATE_TIMEOUT_MS))
    .saturating_add(Duration::from_millis(crate::omp::process::STOP_GRACE_MS))
    .saturating_add(RELAUNCH_MARGIN);

/// What a launch's overlay covers, and what the Project's last launch saw.
pub(in crate::session) struct Cover {
    remembered: Option<BTreeSet<String>>,
    covered: BTreeSet<String>,
}

impl Cover {
    fn new(remembered: Option<BTreeSet<String>>, allow: &BTreeSet<String>) -> Self {
        let mut covered = remembered.clone().unwrap_or_default();
        covered.extend(allow.iter().cloned());
        Self {
            remembered,
            covered,
        }
    }

    fn has_unseen(&self, current: &BTreeSet<String>) -> bool {
        !current.is_subset(&self.covered)
    }
}

/// The names the developer opted in to, from Settings > Sessions.
fn opted_in(allow: &[String]) -> BTreeSet<String> {
    allow.iter().cloned().collect()
}

/// A Project's key: the repository, else the working folder (the Personal Agent has none).
pub(in crate::session) fn project_key(session: &Session, work_dir: &Path) -> String {
    session
        .repository_id
        .clone()
        .unwrap_or_else(|| work_dir.to_string_lossy().into_owned())
}

/// Sets the launch's denied names and says what they cover; `None` for a profile with no overlay.
pub(in crate::session) fn prepare(
    opts: &mut OmpProcessOptions,
    project: &str,
    allow: &[String],
) -> Option<Cover> {
    if !matches!(opts.tool_profile, ToolProfile::Director { .. }) {
        return None;
    }
    let allow = opted_in(allow);
    let cover = Cover::new(remembered(project), &allow);
    opts.mcp_deny = Deny::new(project, denied(&cover.covered, &allow));
    Some(cover)
}

#[derive(Debug, PartialEq, Eq)]
enum Step {
    Wait,
    Done { relaunch: bool },
}

/// One poll's verdict. A name outside the overlay needs a relaunch once the list has stopped
/// changing. With nothing outstanding, a Project with a remembered list is done at once, while one
/// with none holds to the ceiling. At the ceiling the launch goes with what it has and relaunches
/// only for a name the overlay missed.
fn step(
    cover: &Cover,
    current: &BTreeSet<String>,
    previous: Option<&BTreeSet<String>>,
    expired: bool,
) -> Step {
    if expired {
        return Step::Done {
            relaunch: cover.has_unseen(current),
        };
    }
    if cover.has_unseen(current) {
        return if previous == Some(current) {
            Step::Done { relaunch: true }
        } else {
            Step::Wait
        };
    }
    match &cover.remembered {
        // Every name in the dump is already denied, so a remembered name still joining or a server
        // that is down costs nothing: a name the overlay missed would show up as unseen above.
        Some(_) => Step::Done { relaunch: false },
        // Nothing is known about this Project, so more servers may still join: hold to the ceiling.
        None => Step::Wait,
    }
}

/// `None` when the process cannot answer, which ends the wait: it is gone or going.
async fn fetch(proc: &OmpProcess) -> Option<Option<BTreeSet<String>>> {
    let reply = proc
        .request(json!({ "type": "get_state" }), STATE_TIMEOUT_MS)
        .await
        .ok()?;
    let ok = reply.get("success").and_then(|v| v.as_bool()) == Some(true);
    Some(ok.then(|| mcp_names(reply.get("data").unwrap_or(&json!(null)))))
}

/// Holds a Director launch until its MCP tools have joined, remembers what it saw, and returns
/// whether the overlay missed a name so the launch must restart. The names are remembered first, so
/// the relaunch's overlay covers them and the restart happens once. `poll` asks the process for its
/// tools, so a test can answer without one.
async fn settle<P, Fut>(mut poll: P, project: &str, cover: &Cover) -> bool
where
    P: FnMut() -> Fut,
    Fut: Future<Output = Option<Option<BTreeSet<String>>>>,
{
    let deadline = Instant::now() + JOIN_CEILING;
    let mut current = BTreeSet::new();
    let mut previous: Option<BTreeSet<String>> = None;
    let mut answered = false;
    let relaunch = loop {
        match poll().await {
            None => return false,
            Some(Some(names)) => {
                answered = true;
                current = names;
                let expired = Instant::now() >= deadline;
                if let Step::Done { relaunch } = step(cover, &current, previous.as_ref(), expired) {
                    break relaunch;
                }
                previous = Some(current.clone());
            }
            Some(None) => {}
        }
        if Instant::now() >= deadline {
            break cover.has_unseen(&current);
        }
        tokio::time::sleep(POLL_EVERY).await;
    };
    if answered {
        remember(project, &current);
    }
    relaunch
}

/// `settle` for a launch, then frees the hold on first prompts unless the launch is about to restart:
/// the restart keeps it, and the relaunched process sets it again.
pub(in crate::session) async fn settle_launch(
    agent: &SessionAgent,
    proc: &OmpProcess,
    project: &str,
    cover: &Cover,
    allow_relaunch: bool,
) -> bool {
    settle_then_release(
        || fetch(proc),
        project,
        cover,
        allow_relaunch,
        || agent.with_working_mode_state(|s| s.set_settling_mcp(false)),
    )
    .await
}

async fn settle_then_release<P, Fut, R, RFut>(
    poll: P,
    project: &str,
    cover: &Cover,
    allow_relaunch: bool,
    release: R,
) -> bool
where
    P: FnMut() -> Fut,
    Fut: Future<Output = Option<Option<BTreeSet<String>>>>,
    R: FnOnce() -> RFut,
    RFut: Future<Output = ()>,
{
    let restart = restarts(settle(poll, project, cover).await, allow_relaunch);
    if !restart {
        release().await;
    }
    restart
}

/// A launch holds the first prompt while it settles, but a Session with no process has nothing to
/// hold it for: the send path reports that itself.
fn released(settling_mcp: bool, has_process: bool) -> bool {
    !(settling_mcp && has_process)
}

/// Holds a send while a Director launch is still settling its MCP tools, so the first prompt is not
/// written to a process that is about to be relaunched. A launch still settling at the relaunch
/// ceiling refuses the send: the prompt would reach a process that is about to be killed, or one
/// whose MCP tools are not yet denied.
pub(in crate::session) async fn wait_for_settle(agent: &SessionAgent) -> Result<(), AgentError> {
    held_until_settled(|| {
        agent
            .with_working_mode_and_status(|s, _, has_process| released(s.settling_mcp, has_process))
    })
    .await
}

async fn held_until_settled<F, Fut>(released: F) -> Result<(), AgentError>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = bool>,
{
    if super::director::wait_until(released).await {
        return Ok(());
    }
    Err(AgentError::new(
        "director-starting",
        "Director is still starting; try again.",
    ))
}

/// Whether a launch that missed a name restarts. Only the first launch may: the relaunch runs with the
/// missed names in its overlay, and a second restart would never end if a name kept turning up late.
pub(in crate::session) fn restarts(missed: bool, allow_relaunch: bool) -> bool {
    missed && allow_relaunch
}

/// A Director launch already denies every MCP tool it knows by name; an approval request for one is
/// a tool the overlay missed, so it is refused too, in every approval mode, unless the developer
/// opted in to it. The overlay is the guard under yolo, which asks nothing.
fn refuses(tool: &str, launched_director: bool, allow: &BTreeSet<String>) -> bool {
    launched_director
        && tool.starts_with(crate::omp::director_overlay::MCP_PREFIX)
        && !allow.contains(tool)
}

pub(in crate::session) async fn on_request(agent: &SessionAgent, request: &PendingRequest) {
    let PendingRequest::Approval {
        request_id, tool, ..
    } = request
    else {
        return;
    };
    super::ensure_loaded(agent).await;
    let launched_director = agent.with_working_mode_state(|s| s.launched_director).await;
    let allow = opted_in(&agent.director_mcp_allow().await);
    if !refuses(tool, launched_director, &allow) {
        return;
    }
    match agent
        .answer_request(request_id.clone(), json!({ "approve": false }))
        .await
    {
        Ok(()) => {
            let text = format!(
                "Director mode refused {tool}: a Director does not use MCP tools. Staff can."
            );
            agent.lane_notice(text, "info").await;
        }
        Err(err) => log::warn!("director: could not refuse {tool}: {err}"),
    }
}

#[cfg(test)]
#[path = "director_mcp.test.rs"]
mod tests;
