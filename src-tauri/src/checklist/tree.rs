// Which checklist a Session reads and what it may change there (#2674). Only a tree whose root is
// in Director mode shares one list; every other Session keeps its own. Pure over registry rows.

use std::collections::HashMap;

use crate::session::working_mode::WorkingMode;
use crate::store::registry::Session;
use crate::store::session_tree::{descendants, root_of};

/// What the caller is in the shared list. A Staff subagent is never a role: its host call is
/// indistinguishable from its Session's own, and it has no host tool to make one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    /// The home Session: all agent authority over the list.
    Director,
    /// A direct child of the home carrying the Manager flag: its own steps only.
    Manager,
    /// Any other member, which includes a tree deeper than a Manager: it may read, never write.
    ReadOnly,
}

impl Role {
    /// The name a result gives the role.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Director => "director",
            Self::Manager => "manager",
            Self::ReadOnly => "read_only",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TreeCaller {
    /// The root Session, whose checklist file holds the one list.
    pub home_id: String,
    pub role: Role,
}

/// The shared list `caller_id` works in, or `None` when it keeps its own: the Session is unknown or
/// its root is not in Director mode. `modes` holds the mode of each Session that has one loaded; a
/// Session missing from it is not Director. The caller reports Away entered from Director as Director.
pub fn resolve(
    sessions: &[Session],
    modes: &HashMap<String, WorkingMode>,
    caller_id: &str,
) -> Option<TreeCaller> {
    let root = root_of(sessions, caller_id)?;
    if modes.get(&root.id) != Some(&WorkingMode::Director) {
        return None;
    }
    let caller = sessions.iter().find(|s| s.id == caller_id)?;
    let role = if caller.id == root.id {
        Role::Director
    } else if caller.manager && caller.parent_session_id.as_deref() == Some(root.id.as_str()) {
        Role::Manager
    } else {
        Role::ReadOnly
    };
    Some(TreeCaller {
        home_id: root.id.clone(),
        role,
    })
}

/// Every Session that shares `home_id`'s list: the home first, then the Sessions below it that
/// resolve to it (archived ones too, so a reopened panel is current). A Session caught in a loop
/// that happens to pass through the home is its own root, so it is left out.
pub fn members(sessions: &[Session], home_id: &str) -> Vec<String> {
    if root_of(sessions, home_id).is_none_or(|root| root.id != home_id) {
        return Vec::new();
    }
    let mut found = vec![home_id.to_string()];
    found.extend(
        descendants(sessions, home_id)
            .into_iter()
            .filter(|id| root_of(sessions, id).is_some_and(|root| root.id == home_id)),
    );
    found
}

#[cfg(test)]
#[path = "tree.test.rs"]
mod tests;
