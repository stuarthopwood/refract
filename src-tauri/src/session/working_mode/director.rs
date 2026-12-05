// Director mode (#2672, ADR 0025). The hidden instruction steers the model; the limit itself is the
// tool list the process is launched with.

pub(super) const INSTRUCTION: &str = "Director mode is on: you cannot edit files or run commands. Break the request into tasks and delegate each change to Staff with the task tool, then read what they report back and check it against the request. Use the Refract session tools to start or message other Sessions. Say plainly when a Staff report does not show the work done.";

use crate::omp::director_tools::ToolProfile;
use crate::session::agent::SessionAgent;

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
