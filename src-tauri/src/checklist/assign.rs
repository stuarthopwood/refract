// Handing a step to a Manager Session. Split from `ops` so that file stays under the size cap.

use super::model::{Actor, ChecklistItem};
use super::ops::{stamp, ChecklistError, ErrorCode};

/// Whether the id is shaped like a Session id is all this checks; that it names a live child is
/// the scoped engine's call, which alone knows the tree.
pub fn check_assignee_shape(assignee: &str) -> Result<(), ChecklistError> {
    if assignee.is_empty() {
        return Err(ChecklistError::field(
            ErrorCode::InvalidAssignee,
            "assignee",
        ));
    }
    Ok(())
}

/// `None` hands the step back to the Director.
pub fn assign_item(
    item: &mut ChecklistItem,
    assignee: Option<&str>,
    rev: u64,
    actor: Actor,
) -> Result<(), ChecklistError> {
    if let Some(assignee) = assignee {
        check_assignee_shape(assignee)?;
    }
    item.assignee = assignee.map(str::to_string);
    stamp(item, rev, actor);
    Ok(())
}
