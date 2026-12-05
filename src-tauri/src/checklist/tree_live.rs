// `tree::resolve` and `tree::members` over the live registry and the root's working mode, which
// the pure module cannot see. Every checklist entry point resolves through here so the tool, the
// panel's IPC and the pending-complete settle agree on which Sessions share a list.

use std::collections::HashMap;

use tokio::sync::Mutex;

use super::tree::{members, resolve, TreeCaller};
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

#[cfg(test)]
#[path = "tree_live.test.rs"]
mod tests;
