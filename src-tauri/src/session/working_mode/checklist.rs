// A tree stops sharing its Director's checklist the moment the Director leaves the mode, so every
// other Session in it now reads a list of its own and has to be told.

use serde_json::Value;

use crate::checklist::tree::members;
use crate::checklist::tree_live::announce_reads;
use crate::session::agent::SessionAgent;

/// After a mode change: when the Session was a Director and no longer is, tells the rest of its tree
/// which list each now reads. The members come from the registry, which the change did not touch.
pub(super) async fn announce_if_left_director(
    agent: &SessionAgent,
    was_director: bool,
    emit: impl Fn(Value) + Sync,
) {
    if !was_director || agent.with_working_mode_state(|s| s.wants_director()).await {
        return;
    }
    let Some(manager) = agent.tool_manager() else {
        return;
    };
    let registry = agent.tool_registry();
    let sessions = registry.lock().await.snapshot().sessions;
    let others: Vec<String> = members(&sessions, agent.tool_session_id())
        .into_iter()
        .filter(|id| id != agent.tool_session_id())
        .collect();
    announce_reads(registry, &manager, &others, emit).await;
}

#[cfg(test)]
#[path = "checklist.test.rs"]
mod tests;
