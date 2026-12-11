// The mode a Session with no stored mode starts in: the Settings picker for a root Session the
// developer created, Interactive for every other kind.

use super::{manager, WorkingMode};
use crate::session::agent::SessionAgent;

pub(super) const DIRECTOR_NOTICE: &str =
    "New Sessions start in Director mode. Change it in Settings > Sessions.";

/// What a Session with no stored mode starts in, and whether the picker chose it.
pub(super) struct Start {
    pub mode: WorkingMode,
    pub from_picker: bool,
}

/// A Manager, a child another agent created and the Personal Agent never read the picker; a Session
/// with no registry row is none of the root Sessions the developer creates, so it is Interactive too.
async fn takes_picker(agent: &SessionAgent) -> bool {
    if manager::is_manager(agent).await {
        return false;
    }
    agent
        .registry()
        .lock()
        .await
        .get_session(agent.session_id())
        .is_some_and(|row| row.parent_session_id.is_none() && !row.is_personal())
}

/// The mode a Session with no stored mode starts in.
pub(super) async fn start_for(agent: &SessionAgent) -> Start {
    if !takes_picker(agent).await {
        return Start {
            mode: WorkingMode::Interactive,
            from_picker: false,
        };
    }
    let mode = agent
        .settings()
        .lock()
        .await
        .get()
        .default_working_mode
        .mode;
    Start {
        mode,
        from_picker: true,
    }
}

/// Shows the first-Director notice once across Sessions and restarts: the flag is claimed under the
/// settings lock before the notice is appended, so two Sessions starting together cannot both show it.
pub(super) async fn announce_director_default(agent: &SessionAgent) {
    let claimed = {
        let mut settings = agent.settings().lock().await;
        !settings.get().default_working_mode.notice_seen
            && settings.mark_default_mode_notice_seen().await.is_ok()
    };
    if claimed {
        agent.lane_notice(DIRECTOR_NOTICE.to_string(), "info").await;
    }
}

#[cfg(test)]
#[path = "default_mode.test.rs"]
mod tests;
