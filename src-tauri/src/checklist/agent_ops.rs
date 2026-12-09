// Agent authority and all-or-none apply. The agent has bounded authority
// over what the developer wrote or filled in, and a completed item is frozen for it.

use super::assign::assign_item;
use super::auto_run_ops::reconcile;
use super::dependencies::{check_can_start, refresh_waiting};
use super::model::{Actor, Checklist, ChecklistItem, ItemOwner, ItemStatus};
use super::ops::{
    add_item, bump_rev, check_op_count, edit_item, find, move_item, reject_locked, remove_item,
    set_status, set_value, Applied, ChecklistError, ChecklistOp, EditFields, ErrorCode,
};

/// Applies an agent's op batch to a checklist all-or-none under agent authority. `reader` is the
/// Session that makes the call: its own issued watermark bounds the `base_rev` it may quote.
pub fn apply_agent(
    list: &Checklist,
    reader: &str,
    base_rev: u64,
    ops: &[ChecklistOp],
) -> Result<Applied, ChecklistError> {
    check_op_count(ops.len())?;
    check_conflicts(list, reader, base_rev, ops)?;
    // Ops run on a clone so the first failing op leaves the caller's checklist untouched.
    let mut next = list.clone();
    let rev = bump_rev(&mut next);
    let mut added_ids = Vec::new();
    for op in ops {
        apply_one(&mut next, op, rev, &mut added_ids)?;
    }
    refresh_waiting(&mut next);
    let reconciled = reconcile(list, &mut next);
    Ok(Applied {
        checklist: next,
        added_ids,
        reconciled,
    })
}

/// Checked against the checklist as the agent last saw it: an item stamped above `base_rev` (capped
/// at the rev actually issued to the agent) was changed by someone since, and the whole call fails
/// listing every such item.
fn check_conflicts(
    list: &Checklist,
    reader: &str,
    base_rev: u64,
    ops: &[ChecklistOp],
) -> Result<(), ChecklistError> {
    // A rev the agent was never told about must not hide a change it has not seen.
    let base_rev = base_rev.min(list.cursor(reader).issued_seen_rev);
    let mut changed: Vec<String> = Vec::new();
    for id in ops.iter().filter_map(ChecklistOp::target_id) {
        let stale = list.items.iter().any(|i| i.id == id && i.rev > base_rev);
        if stale && !changed.iter().any(|c| c == id) {
            changed.push(id.to_string());
        }
    }
    if changed.is_empty() {
        Ok(())
    } else {
        Err(ChecklistError::items(ErrorCode::Conflict, changed))
    }
}

fn is_developer_owned(item: &ChecklistItem) -> bool {
    item.created_by == Actor::Developer || item.edited_by_developer
}

fn has_developer_value(item: &ChecklistItem) -> bool {
    item.value_by == Some(Actor::Developer)
}

fn frozen(item: &ChecklistItem) -> Result<(), ChecklistError> {
    if item.status == ItemStatus::Complete {
        return Err(ChecklistError::item(ErrorCode::ItemComplete, &item.id));
    }
    Ok(())
}

/// An agent-set value does not count: the agent could otherwise satisfy its own gate.
fn complete_allowed(item: &ChecklistItem) -> Result<(), ChecklistError> {
    if item.owner == ItemOwner::Human {
        return Err(ChecklistError::item(ErrorCode::HumanOwned, &item.id));
    }
    if item.requires_value && !has_developer_value(item) {
        return Err(ChecklistError::item(ErrorCode::ValueRequired, &item.id));
    }
    Ok(())
}

/// The remove cascade rewrites every dependent's `dependsOn`, so it may not reach an item the
/// agent could not edit itself: a completed one, or one the developer wrote or edited.
fn check_dependents_writable(list: &Checklist, removed_id: &str) -> Result<(), ChecklistError> {
    for dependent in list
        .items
        .iter()
        .filter(|i| i.depends_on.iter().any(|d| d == removed_id))
    {
        frozen(dependent)?;
        if is_developer_owned(dependent) {
            return Err(ChecklistError::item(
                ErrorCode::DeveloperItem,
                &dependent.id,
            ));
        }
    }
    Ok(())
}

fn apply_one(
    list: &mut Checklist,
    op: &ChecklistOp,
    rev: u64,
    added_ids: &mut Vec<String>,
) -> Result<(), ChecklistError> {
    match op {
        ChecklistOp::Add { after, item } => {
            let id = add_item(list, after.as_deref(), item, rev, Actor::Agent)?;
            added_ids.push(id);
        }
        ChecklistOp::Edit {
            id,
            text,
            group,
            depends_on,
            time_box,
            alarm,
            ..
        } => {
            let at = find(list, id)?;
            frozen(&list.items[at])?;
            reject_locked(op)?;
            if is_developer_owned(&list.items[at]) {
                return Err(ChecklistError::item(ErrorCode::DeveloperItem, id));
            }
            let fields = EditFields {
                text: text.as_deref(),
                group: group.as_deref(),
                depends_on: depends_on.as_deref(),
                time_box: time_box.as_ref(),
                alarm: alarm.as_ref(),
            };
            edit_item(list, id, fields, rev, Actor::Agent)?;
        }
        ChecklistOp::Move { id, after } => {
            frozen(&list.items[find(list, id)?])?;
            move_item(list, id, after.as_deref(), rev, Actor::Agent)?;
        }
        ChecklistOp::Remove { id } => {
            let item = &list.items[find(list, id)?];
            frozen(item)?;
            if is_developer_owned(item) || has_developer_value(item) {
                return Err(ChecklistError::item(ErrorCode::DeveloperItem, id));
            }
            check_dependents_writable(list, id)?;
            remove_item(list, id, rev, Actor::Agent)?;
        }
        ChecklistOp::SetStatus { id, status } => {
            let at = find(list, id)?;
            frozen(&list.items[at])?;
            if *status == ItemStatus::Complete {
                complete_allowed(&list.items[at])?;
            }
            check_can_start(list, id, *status)?;
            set_status(&mut list.items[at], *status, rev, Actor::Agent);
        }
        ChecklistOp::SetValue { id, value } => {
            let at = find(list, id)?;
            frozen(&list.items[at])?;
            if has_developer_value(&list.items[at]) {
                return Err(ChecklistError::item(ErrorCode::DeveloperItem, id));
            }
            set_value(&mut list.items[at], value, rev, Actor::Agent)?;
        }
        ChecklistOp::Assign { id, assignee } => {
            let at = find(list, id)?;
            frozen(&list.items[at])?;
            assign_item(&mut list.items[at], assignee.as_deref(), rev, Actor::Agent)?;
        }
        // The scheduled run is the developer's call: it sends the agent a turn on its own.
        ChecklistOp::SetAutoRun { .. } => {
            return Err(ChecklistError::field(ErrorCode::FieldLocked, "autoRun"));
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "agent_ops.test.rs"]
mod tests;
