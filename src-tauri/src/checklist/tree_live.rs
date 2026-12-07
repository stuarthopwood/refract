// `tree::resolve` and `tree::members` over the live registry and the root's working mode, which
// the pure module cannot see. Every checklist entry point resolves through here so the tool, the
// panel's IPC and the pending-complete settle agree on which Sessions share a list.

use std::collections::HashMap;

use serde_json::Value;
use tokio::sync::Mutex;

use super::auto_run::{now_ms, run_states};
use super::model::Actor;
use super::store::LiveSession;
use super::tree::{members, resolve, TreeCaller};
use crate::events::checklist::emit_checklist_update;
use crate::session::working_mode::{is_director, persisted_is_director, WorkingMode};
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::session_tree::root_of;

/// The shared list `caller_id` works in, or `None` when it keeps its own. A root with no live agent
/// is read from its stored mode, so a Director that has not been started since a restart still owns
/// its tree; nothing is spawned to ask it.
pub async fn resolve_live(
    registry: &Mutex<RegistryStore>,
    manager: &SessionManager,
    caller_id: &str,
) -> Option<TreeCaller> {
    let sessions = registry.lock().await.snapshot().sessions;
    let root_id = root_of(&sessions, caller_id)?.id.clone();
    let director = match manager.get_agent(&root_id) {
        Some(root) => is_director(&root).await,
        None => persisted_is_director(&root_id).await,
    };
    let mut modes = HashMap::new();
    if director {
        modes.insert(root_id, WorkingMode::Director);
    }
    resolve(&sessions, &modes, caller_id)
}

/// Who to tell about a write to `owner`'s checklist file: every Session sharing it when `owner` is
/// a Director's home, else `owner` alone.
pub async fn audience_live(
    registry: &Mutex<RegistryStore>,
    manager: &SessionManager,
    owner: &str,
) -> Vec<String> {
    match resolve_live(registry, manager, owner).await {
        Some(tree) if tree.home_id == owner => {
            members(&registry.lock().await.snapshot().sessions, owner)
        }
        _ => vec![owner.to_string()],
    }
}

/// Tells each of `sessions` the list it reads now, after a change to which tree it is in or whether
/// the tree is a Director's. A Session that left a shared list gets its own; one with no list gets
/// nothing, since the renderer already refetches a Session whose tree key changed.
pub async fn announce_reads(
    registry: &Mutex<RegistryStore>,
    manager: &SessionManager,
    sessions: &[String],
    emit: impl Fn(Value) + Sync,
) {
    for id in sessions {
        let home = resolve_live(registry, manager, id)
            .await
            .map_or_else(|| id.clone(), |tree| tree.home_id);
        let known = registry.lock().await.get_session(&home).is_some();
        let Ok(live) = LiveSession::check(
            &home,
            |_| known,
            crate::ipc::sessions_lifecycle::delete_in_flight::is_deleting,
        ) else {
            continue;
        };
        let Ok(Some((list, runs))) = manager
            .checklists()
            .read(&live, |file| {
                file.active
                    .as_ref()
                    .map(|list| (list.clone(), run_states(list, file, now_ms())))
            })
            .await
        else {
            continue;
        };
        emit_checklist_update(
            &emit,
            std::slice::from_ref(id),
            &list,
            &runs,
            Actor::Developer,
            false,
        );
    }
}

#[cfg(test)]
#[path = "tree_live.test.rs"]
mod tests;
