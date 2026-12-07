// Dependencies between items (#2167). Both engines validate `dependsOn` here so they cannot
// drift, and "waiting" is derived from the stored ids on every read; it is never stored as a status.

use std::collections::HashSet;

use super::model::{Actor, Checklist, ChecklistFile, ChecklistItem, ItemStatus, MAX_DEPENDS_ON};
use super::ops::{find, stamp, ChecklistError, ErrorCode};

/// Past this many ids the call is refused before any work, so a huge list cannot cost a quadratic
/// duplicate scan; the real cap below is counted on the collapsed list.
const MAX_DEPENDS_ON_INPUT: usize = 10 * MAX_DEPENDS_ON;

/// The checked list: duplicates collapse (first occurrence wins), and the cap is counted after.
/// `own_id` is the item being edited, `None` for an item not yet added, which cannot be in a cycle
/// because nothing depends on it.
pub fn validate_depends_on(
    list: &Checklist,
    own_id: Option<&str>,
    ids: &[String],
) -> Result<Vec<String>, ChecklistError> {
    if ids.len() > MAX_DEPENDS_ON_INPUT {
        return Err(ChecklistError::field(
            ErrorCode::TooManyDependencies,
            "dependsOn",
        ));
    }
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

/// A file's own `dependsOn` is trusted nowhere else, so a load drops what could never be set
/// through an op (unknown ids, self-references, duplicates, more than the cap) and then derives
/// `waitingOn`. A cycle cannot be undone without guessing which edge to cut, so it is kept: the
/// items just stay waiting, and every walk over the graph already terminates.
pub fn repair_after_load(file: &mut ChecklistFile) {
    for list in file.active.iter_mut().chain(file.archived.iter_mut()) {
        sanitise_dependencies(list);
    }
    refresh_file_waiting(file);
}

fn sanitise_dependencies(list: &mut Checklist) {
    let known: HashSet<String> = list.items.iter().map(|i| i.id.clone()).collect();
    for item in &mut list.items {
        let mut kept: Vec<String> = Vec::new();
        for id in &item.depends_on {
            if *id != item.id && known.contains(id) && !kept.contains(id) {
                kept.push(id.clone());
            }
        }
        kept.truncate(MAX_DEPENDS_ON);
        item.depends_on = kept;
    }
    let cyclic = list
        .items
        .iter()
        .any(|i| i.depends_on.iter().any(|d| reaches(list, d, &i.id)));
    if cyclic {
        log::warn!(
            "checklist {}: loaded with a dependency cycle; its items stay waiting",
            list.id
        );
    }
}

/// Recomputes `waitingOn` on every list the file holds; the wire serves archived lists too.
pub fn refresh_file_waiting(file: &mut ChecklistFile) {
    for list in file.active.iter_mut().chain(file.archived.iter_mut()) {
        refresh_waiting(list);
    }
}

/// `waitingOn` is derived, so it is emptied before a write and never reaches disk.
pub fn clear_file_waiting(file: &mut ChecklistFile) {
    for list in file.active.iter_mut().chain(file.archived.iter_mut()) {
        for item in &mut list.items {
            item.waiting_on.clear();
        }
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
