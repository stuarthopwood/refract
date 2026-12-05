// Who may change which step of a Director tree's shared list (#2674). The role gate and the
// assignee checks sit in front of `apply_agent`, so every rule the agent engine already holds
// (frozen when complete, human-owned, developer values, `dependsOn`) still applies unchanged.

use super::agent_ops::apply_agent;
use super::model::Checklist;
use super::ops::{check_op_count, Applied, ChecklistError, ChecklistOp, ErrorCode, NewItem};
use super::tree::Role;

/// The Session making the call and what it is in the tree. Its id is also the reader whose cursor
/// bounds the `baseRev` it may quote.
#[derive(Debug, Clone, Copy)]
pub struct Caller<'a> {
    pub session_id: &'a str,
    pub role: Role,
}

/// Applies an op batch under the caller's role, all-or-none. `live_children` are the ids an
/// `assignee` may name. A call with any out-of-scope op is refused whole and the list is untouched.
pub fn apply_scoped(
    list: &Checklist,
    caller: &Caller,
    live_children: &[String],
    base_rev: u64,
    ops: &[ChecklistOp],
) -> Result<Applied, ChecklistError> {
    check_op_count(ops.len())?;
    match caller.role {
        Role::ReadOnly => Err(ChecklistError::new(ErrorCode::ReadOnlyRole)),
        Role::Director => {
            check_assignees(live_children, ops)?;
            run(list, caller, base_rev, ops)
        }
        Role::Manager => {
            let own = manager_ops(list, caller.session_id, ops)?;
            run(list, caller, base_rev, &own)
        }
    }
}

fn run(
    list: &Checklist,
    caller: &Caller,
    base_rev: u64,
    ops: &[ChecklistOp],
) -> Result<Applied, ChecklistError> {
    let mut applied = apply_agent(list, caller.session_id, base_rev, ops)?;
    let rev = applied.checklist.rev;
    for item in applied.checklist.items.iter_mut().filter(|i| i.rev == rev) {
        item.updated_by_session = Some(caller.session_id.to_string());
    }
    Ok(applied)
}

fn check_assignees(live_children: &[String], ops: &[ChecklistOp]) -> Result<(), ChecklistError> {
    for op in ops {
        let named = match op {
            ChecklistOp::Add { item, .. } => item.assignee.as_deref(),
            ChecklistOp::Assign { assignee, .. } => assignee.as_deref(),
            _ => None,
        };
        check_named(live_children, named)?;
    }
    Ok(())
}

fn check_named(live_children: &[String], named: Option<&str>) -> Result<(), ChecklistError> {
    if named.is_some_and(|id| !live_children.iter().any(|c| c == id)) {
        return Err(ChecklistError::field(
            ErrorCode::InvalidAssignee,
            "assignee",
        ));
    }
    Ok(())
}

/// The steps a `create` brings: each may name a live child of the home Session or nobody. Outside a
/// Director's tree `live_children` is empty, so any assignee is refused.
pub fn check_new_assignees(
    live_children: &[String],
    items: &[NewItem],
) -> Result<(), ChecklistError> {
    items
        .iter()
        .try_for_each(|item| check_named(live_children, item.assignee.as_deref()))
}

/// The `add` ops of an update by a caller outside any Director's tree, which has no child to assign
/// to.
pub fn check_added_assignees(ops: &[ChecklistOp]) -> Result<(), ChecklistError> {
    ops.iter().try_for_each(|op| match op {
        ChecklistOp::Add { item, .. } => check_named(&[], item.assignee.as_deref()),
        _ => Ok(()),
    })
}

/// The batch a Manager may run: its own steps, plus adds that Refract stamps with the Manager's id
/// whatever the op says. Every other step the batch names is listed in one `not_assignee`. An id
/// that names no step passes through so the engine answers `unknown_item` or `item_removed`.
fn manager_ops(
    list: &Checklist,
    me: &str,
    ops: &[ChecklistOp],
) -> Result<Vec<ChecklistOp>, ChecklistError> {
    let mut foreign: Vec<String> = Vec::new();
    let mut scoped = Vec::with_capacity(ops.len());
    for op in ops {
        match op {
            ChecklistOp::Add { after, item } => scoped.push(ChecklistOp::Add {
                after: after.clone(),
                item: NewItem {
                    assignee: Some(me.to_string()),
                    ..item.clone()
                },
            }),
            ChecklistOp::Assign { id, .. } => push_unique(&mut foreign, id),
            other => {
                if let Some(id) = other.target_id() {
                    if belongs_to_another(list, id, me) {
                        push_unique(&mut foreign, id);
                    }
                    if matches!(other, ChecklistOp::Remove { .. }) {
                        foreign_dependents(list, id, me, &mut foreign);
                    }
                }
                scoped.push(other.clone());
            }
        }
    }
    if foreign.is_empty() {
        Ok(scoped)
    } else {
        Err(ChecklistError::items(ErrorCode::NotAssignee, foreign))
    }
}

fn belongs_to_another(list: &Checklist, id: &str, me: &str) -> bool {
    list.items
        .iter()
        .find(|i| i.id == id)
        .is_some_and(|i| i.assignee.as_deref() != Some(me))
}

/// A remove rewrites every dependent's `dependsOn`, so it may not reach a step the Manager could
/// not change itself. The reverse holds: its own step may depend on anyone's.
fn foreign_dependents(list: &Checklist, removed: &str, me: &str, out: &mut Vec<String>) {
    for dependent in list
        .items
        .iter()
        .filter(|i| i.depends_on.iter().any(|d| d == removed))
        .filter(|i| i.assignee.as_deref() != Some(me))
    {
        push_unique(out, &dependent.id);
    }
}

fn push_unique(ids: &mut Vec<String>, id: &str) {
    if !ids.iter().any(|known| known == id) {
        ids.push(id.to_string());
    }
}

#[cfg(test)]
#[path = "manager_ops.test.rs"]
mod tests;
