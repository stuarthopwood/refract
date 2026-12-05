// Director mode (#2672, ADR 0025). The hidden instruction steers the model; the limit itself is the
// tool list the process is launched with.

pub(super) const INSTRUCTION: &str = "Director mode is on: you cannot edit files or run commands. Break the request into tasks and delegate each change to Staff with the task tool, then read what they report back and check it against the request. Use the Refract session tools to start or message other Sessions. Say plainly when a Staff report does not show the work done.";

use std::time::Duration;

use super::WorkingMode;
use crate::omp::director_tools::ToolProfile;
use crate::session::agent::{AgentError, SessionAgent};

/// The launch profile for a mode that wants (`director`) or does not want the Director tool list. `strict`
/// only changes the list, never whether a launch is stale, so a Strict change waits for the next launch (FR-685).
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

/// How long `enter` waits for the relaunch a switch caused; a failed relaunch never finishes.
const RELAUNCH_WAIT: Duration = Duration::from_secs(30);
const RELAUNCH_POLL: Duration = Duration::from_millis(100);

/// Whether the Session is in Director mode now, loading the stored mode first.
pub async fn is_on(agent: &SessionAgent) -> bool {
    super::ensure_loaded(agent).await;
    agent
        .with_working_mode_state(|s| s.mode == WorkingMode::Director)
        .await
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
    if reply.get("pending").and_then(|p| p.as_bool()) == Some(true) {
        return Ok(Entered::AfterTurn);
    }
    if live && !relaunched(agent).await {
        return Err(AgentError::new(
            "director-restart-timeout",
            "Director mode is on, but the Session did not restart in time, so your message was not sent.",
        ));
    }
    Ok(Entered::Ready)
}

/// Polls until the process matches the mode and no restart is in flight; `false` on timeout.
async fn relaunched(agent: &SessionAgent) -> bool {
    let deadline = tokio::time::Instant::now() + RELAUNCH_WAIT;
    loop {
        let settled = agent
            .with_working_mode_state(|s| !super::launch_is_stale(s) && !s.restarting)
            .await;
        if settled && agent.has_process().await {
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(RELAUNCH_POLL).await;
    }
}
