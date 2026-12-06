// Director mode. The hidden instruction steers the model; the limit itself is the tool list the
// process is launched with.

const WITH_MANAGERS: &str = "Director mode is on: you cannot edit files or run commands. Break the request into tasks and delegate each change to Staff with the task tool, then read what they report back and check it against the request. A goal or lane that needs its own branch goes to a Manager: start one with refract_create_session and manager set to true. A Manager owns that one goal, delegates to its own Staff and reports to you with refract_send_session_message. Use the Refract session tools to start or message other Sessions. Say plainly when a Staff or Manager report does not show the work done.";
const STAFF_ONLY: &str = "Director mode is on: you cannot edit files or run commands. Break the request into tasks and delegate each change to Staff with the task tool, then read what they report back and check it against the request. Delegate to Staff only: do not create Managers. Use the Refract session tools to start or message other Sessions. Say plainly when a Staff report does not show the work done.";

/// The hidden instruction: the Managers paragraph only while Use Managers is on, since a Director that
/// is told to start Managers it may not create would only collect refusals.
pub(super) fn instruction(use_managers: bool) -> &'static str {
    if use_managers {
        WITH_MANAGERS
    } else {
        STAFF_ONLY
    }
}

use std::future::Future;
use std::time::Duration;

use crate::omp::director_tools::ToolProfile;
use crate::session::agent::{AgentError, SessionAgent};

use super::director_mcp::RELAUNCH_WAIT;

/// The launch profile for a mode that wants (`director`) or does not want the Director tool list. `strict`
/// only changes the list, never whether a launch is stale, so a Strict change waits for the next launch.
pub(super) fn profile_for(director: bool, strict: bool) -> ToolProfile {
    if director {
        ToolProfile::Director { strict }
    } else {
        ToolProfile::Standard
    }
}

/// The profile the next launch uses, recorded so a later switch knows whether it needs a restart.
pub(in crate::session) async fn profile_for_launch(
    agent: &SessionAgent,
    strict: bool,
) -> ToolProfile {
    super::ensure_loaded(agent).await;
    agent
        .with_working_mode_state(|s| {
            s.launched_director = s.wants_director();
            profile_for(s.launched_director, strict)
        })
        .await
}

const RELAUNCH_POLL: Duration = Duration::from_millis(100);

/// Whether the Session is in Director mode now, loading the stored mode first. Away entered from
/// Director counts: it keeps the Director tool list, so it is still Director's to switch off.
pub async fn is_on(agent: &SessionAgent) -> bool {
    super::ensure_loaded(agent).await;
    agent.with_working_mode_state(|s| s.wants_director()).await
}

/// What `enter` left the Session in.
#[derive(Debug, PartialEq, Eq)]
pub enum Entered {
    /// Director is on and the running process carries its tool list.
    Ready,
    /// The Session is mid-turn, so Director starts when the turn settles.
    AfterTurn,
}

/// Switches to Director. Switching a live process restarts it, so the caller is held until the
/// relaunched process is up: a prompt sent earlier would reach the old, unrestricted one.
pub async fn enter(agent: &SessionAgent) -> Result<Entered, AgentError> {
    let live = agent.has_process().await;
    let reply = super::set_mode(agent, "director").await?;
    let pending = reply.get("pending").and_then(|p| p.as_bool()) == Some(true);
    entered(live, pending, || relaunch_settled(agent)).await
}

/// What a switch leaves: held for the turn, ready at once, or ready once the relaunch has settled.
async fn entered<F, Fut>(live: bool, pending: bool, settled: F) -> Result<Entered, AgentError>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = bool>,
{
    if pending {
        return Ok(Entered::AfterTurn);
    }
    if live && !wait_until(settled).await {
        return Err(AgentError::new(
            "director-restart-timeout",
            "Director mode is on, but the Session did not restart in time, so your message was not sent.",
        ));
    }
    Ok(Entered::Ready)
}

/// Whether the process matches the mode, no restart is in flight and the launch has settled: the
/// process is recorded while a Director launch still polls for MCP tools, and a prompt sent then
/// could be killed by the relaunch.
fn launch_settled(s: &super::State) -> bool {
    !super::launch_is_stale(s) && !s.restarting && !s.settling_mcp
}

async fn relaunch_settled(agent: &SessionAgent) -> bool {
    agent.with_working_mode_state(|s| launch_settled(s)).await && agent.has_process().await
}

/// Polls `settled` until it holds; `false` on timeout.
pub(super) async fn wait_until<F, Fut>(mut settled: F) -> bool
where
    F: FnMut() -> Fut,
    Fut: Future<Output = bool>,
{
    let deadline = tokio::time::Instant::now() + RELAUNCH_WAIT;
    loop {
        if settled().await {
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(RELAUNCH_POLL).await;
    }
}

#[cfg(test)]
#[path = "director.test.rs"]
mod tests;
