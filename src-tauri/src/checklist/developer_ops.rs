// Developer apply. The same ops as the agent, without the freeze
// or the authorship limits; the developer can reopen a completed item and edit anything but the
// three fields fixed at creation.

use super::alarms::{Clock, SystemClock};
use super::assign::assign_item;
use super::auto_run_ops::{reconcile, set_auto_run};
use super::dependencies::{check_can_start, refresh_waiting};
use super::model::{Actor, Checklist, ChecklistItem, ItemStatus, LastDeveloperOp, OpKind};
use super::ops::{
    add_item, bump_rev, edit_item, find, move_item, reject_locked, remove_item, set_status,
    set_value, Applied, ChecklistError, ChecklistOp, EditFields, ErrorCode,
};

/// One op per call (`checklist.mutate`). `base_rev` only guards the agent's changes: two developer
/// ops never conflict, so a stale panel can still tick.
pub fn apply_developer(
    list: &Checklist,
    base_rev: u64,
    op: &ChecklistOp,
) -> Result<Applied, ChecklistError> {
    apply_developer_at(list, base_rev, op, SystemClock.now_ms())
}

/// `apply_developer` with the clock given, which `setAutoRun` needs to refuse a moment that has
/// passed.
pub fn apply_developer_at(
    list: &Checklist,
    base_rev: u64,
    op: &ChecklistOp,
    now_ms: i64,
) -> Result<Applied, ChecklistError> {
    check_agent_change(list, base_rev, op)?;
    let mut next = list.clone();
    let rev = bump_rev(&mut next);
    let mut added_ids = Vec::new();
    match op {
        ChecklistOp::Add { after, item } => {
            let id = add_item(&mut next, after.as_deref(), item, rev, Actor::Developer)?;
            let at = find(&next, &id)?;
            record(&mut next.items[at], OpKind::Add, rev, Vec::new());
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
            find(&next, id)?;
            reject_locked(op)?;
            let fields = EditFields {
                text: text.as_deref(),
                group: group.as_deref(),
                depends_on: depends_on.as_deref(),
                time_box: time_box.as_ref(),
                alarm: alarm.as_ref(),
            };
            let changed = edit_item(&mut next, id, fields, rev, Actor::Developer)?;
            let at = find(&next, id)?;
            let item = &mut next.items[at];
            item.edited_by_developer = true;
            record(item, OpKind::Edit, rev, changed);
        }
        ChecklistOp::Move { id, after } => {
            move_item(&mut next, id, after.as_deref(), rev, Actor::Developer)?;
            let at = find(&next, id)?;
            record(&mut next.items[at], OpKind::Move, rev, Vec::new());
        }
        ChecklistOp::Remove { id } => {
            for dependent in remove_item(&mut next, id, rev, Actor::Developer)? {
                let at = find(&next, &dependent)?;
                record(
                    &mut next.items[at],
                    OpKind::Edit,
                    rev,
                    vec!["dependsOn".into()],
                );
            }
        }
        ChecklistOp::SetStatus { id, status } => {
            let at = find(&next, id)?;
            check_can_start(&next, id, *status)?;
            let item = &mut next.items[at];
            // Any value counts here, the agent's included; only the agent's own gate is stricter.
            if *status == ItemStatus::Complete && item.requires_value && item.value.is_none() {
                return Err(ChecklistError::item(ErrorCode::ValueRequired, id));
            }
            set_status(item, *status, rev, Actor::Developer);
            record(item, OpKind::SetStatus, rev, Vec::new());
        }
        ChecklistOp::SetValue { id, value } => {
            let at = find(&next, id)?;
            let item = &mut next.items[at];
            set_value(item, value, rev, Actor::Developer)?;
            record(item, OpKind::SetValue, rev, Vec::new());
        }
        ChecklistOp::Assign { id, assignee } => {
            let at = find(&next, id)?;
            let item = &mut next.items[at];
            assign_item(item, assignee.as_deref(), rev, Actor::Developer)?;
            record(item, OpKind::Edit, rev, vec!["assignee".into()]);
        }
        ChecklistOp::SetAutoRun { id, auto_run } => {
            let at = find(&next, id)?;
            let item = &mut next.items[at];
            set_auto_run(item, auto_run.as_ref(), now_ms, rev, Actor::Developer)?;
            item.edited_by_developer = true;
            record(item, OpKind::Edit, rev, vec!["autoRun".into()]);
        }
    }
    refresh_waiting(&mut next);
    let reconciled = reconcile(list, &mut next);
    Ok(Applied {
        checklist: next,
        added_ids,
        reconciled,
    })
}

/// Only the last toucher is known, so a developer change made after an unseen agent change hides
/// it; the agent's change is still in the panel's next `checklist:update`.
fn check_agent_change(
    list: &Checklist,
    base_rev: u64,
    op: &ChecklistOp,
) -> Result<(), ChecklistError> {
    match op.target_id() {
        Some(id) => check_item_unseen_agent_change(list, base_rev, id),
        None => Ok(()),
    }
}

/// `item_changed` when the agent touched the item after the panel's `baseRev`. The send path uses
/// it directly because `value` and `complete` act on one item without going through an op.
pub fn check_item_unseen_agent_change(
    list: &Checklist,
    base_rev: u64,
    id: &str,
) -> Result<(), ChecklistError> {
    let agent_changed = list
        .items
        .iter()
        .any(|i| i.id == id && i.rev > base_rev && i.updated_by == Actor::Agent);
    if agent_changed {
        Err(ChecklistError::item(ErrorCode::ItemChanged, id))
    } else {
        Ok(())
    }
}

/// A later op replaces only the record of its own kind, so a `move` never hides an unseen tick.
fn record(item: &mut ChecklistItem, kind: OpKind, rev: u64, fields: Vec<String>) {
    item.last_developer_ops.retain(|r| r.kind != kind);
    item.last_developer_ops
        .push(LastDeveloperOp { kind, rev, fields });
}

#[cfg(test)]
#[path = "developer_ops.test.rs"]
mod tests;
