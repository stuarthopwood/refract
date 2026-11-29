// Dependencies between items (#2167). Both engines validate `dependsOn` here so they cannot
// drift, and "waiting" is derived from the stored ids on every read; it is never stored as a status.

use std::collections::HashSet;

use super::model::{Actor, Checklist, ChecklistItem, ItemStatus, MAX_DEPENDS_ON};
use super::ops::{find, stamp, ChecklistError, ErrorCode};

/// The checked list: duplicates collapse (first occurrence wins), and the cap is counted after.
/// `own_id` is the item being edited, `None` for an item not yet added, which cannot be in a cycle
/// because nothing depends on it.
pub fn validate_depends_on(
    list: &Checklist,
    own_id: Option<&str>,
    ids: &[String],
) -> Result<Vec<String>, ChecklistError> {
    let mut unique: Vec<String> = Vec::with_capacity(ids.len());
    for id in ids {
        if !unique.contains(id) {
            unique.push(id.clone());
        }
    }
    if unique.len() > MAX_DEPENDS_ON {
        return Err(ChecklistError::field(
            ErrorCode::TooManyDependencies,
            "dependsOn",
        ));
    }
    for id in &unique {
        if own_id == Some(id.as_str()) {
            return Err(ChecklistError::item(ErrorCode::DependencyCycle, id));
        }
        find(list, id)?;
        if own_id.is_some_and(|own| reaches(list, id, own)) {
            return Err(ChecklistError::item(ErrorCode::DependencyCycle, id));
        }
    }
    Ok(unique)
}

/// Whether `target` is `start` or something `start` transitively waits on.
fn reaches(list: &Checklist, start: &str, target: &str) -> bool {
    let mut seen: HashSet<&str> = HashSet::new();
    let mut stack = vec![start];
    while let Some(id) = stack.pop() {
        if id == target {
            return true;
        }
        if !seen.insert(id) {
            continue;
        }
        if let Some(item) = list.items.iter().find(|i| i.id == id) {
            stack.extend(item.depends_on.iter().map(String::as_str));
        }
    }
    false
}

/// The incomplete subset of the item's `dependsOn`; empty once the item is complete.
pub fn waiting_on(list: &Checklist, item: &ChecklistItem) -> Vec<String> {
    if item.status == ItemStatus::Complete {
        return Vec::new();
    }
    item.depends_on
        .iter()
        .filter(|id| {
            list.items
                .iter()
                .any(|other| &other.id == *id && other.status != ItemStatus::Complete)
        })
        .cloned()
        .collect()
}

/// Recomputes every item's derived `waitingOn`. Call it after anything that can change a status or
/// a dependency, and after a load.
pub fn refresh_waiting(list: &mut Checklist) {
    let waiting: Vec<Vec<String>> = list.items.iter().map(|i| waiting_on(list, i)).collect();
    for (item, waiting) in list.items.iter_mut().zip(waiting) {
        item.waiting_on = waiting;
    }
}

/// Refuses a move to `in_progress` while a dependency is unfinished, naming the unmet ids. Every
/// other status is free, and an item already in progress is not moved back by a reopened
/// dependency.
pub fn check_can_start(
    list: &Checklist,
    id: &str,
    status: ItemStatus,
) -> Result<(), ChecklistError> {
    if status != ItemStatus::InProgress {
        return Ok(());
    }
    let item = &list.items[find(list, id)?];
    if item.status == ItemStatus::InProgress {
        return Ok(());
    }
    let unmet = waiting_on(list, item);
    if unmet.is_empty() {
        Ok(())
    } else {
        Err(ChecklistError::items(ErrorCode::WaitingOnDependency, unmet))
    }
}

/// Drops a removed id from every dependent, stamping each changed one with the remove's revision
/// and actor. Returns the ids of the dependents it changed.
pub fn clear_dependency(
    list: &mut Checklist,
    removed_id: &str,
    rev: u64,
    actor: Actor,
) -> Vec<String> {
    let mut changed = Vec::new();
    for item in &mut list.items {
        if item.depends_on.iter().any(|d| d == removed_id) {
            item.depends_on.retain(|d| d != removed_id);
            stamp(item, rev, actor);
            changed.push(item.id.clone());
        }
    }
    changed
}

#[cfg(test)]
#[path = "dependencies.test.rs"]
mod tests;
