// Op decoding and the mechanics both engines share. Authority (who may do what) lives in
// `agent_ops` and `developer_ops`; this file only changes a checklist and never decides permission,
// so the two engines cannot drift on how an op takes effect.

use serde::Deserialize;
use serde_json::Value;

use super::auto_run_ops::Reconciled;
use super::dependencies::{clear_dependency, validate_depends_on};
use super::ids::take_item_id;
use super::model::{
    Actor, AutoRun, Checklist, ChecklistItem, ItemOwner, ItemStatus, RemovedEntry, MAX_ITEMS,
    MAX_OPS, MAX_REMOVED,
};
use super::time_box_ops::validate_time_fields;
use super::validate::{validate, Field, FieldError, FieldErrorKind};
use crate::ipc::now_iso8601;

/// Machine-readable reason an operation was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    InvalidInput,
    TooLarge,
    UnknownItem,
    ItemRemoved,
    Conflict,
    ItemChanged,
    DeveloperItem,
    FieldLocked,
    HumanOwned,
    ValueRequired,
    ItemComplete,
    ChecklistExists,
    NotAgentCompletable,
    DependencyCycle,
    TooManyDependencies,
    WaitingOnDependency,
    InvalidTimeBox,
    InvalidAlarm,
    NotAssignee,
    ReadOnlyRole,
    InvalidAssignee,
    NoTimeBox,
    MomentPassed,
}

impl ErrorCode {
    /// Every error code, for exhaustive checks.
    pub const ALL: [Self; 23] = [
        Self::InvalidInput,
        Self::TooLarge,
        Self::UnknownItem,
        Self::ItemRemoved,
        Self::Conflict,
        Self::ItemChanged,
        Self::DeveloperItem,
        Self::FieldLocked,
        Self::HumanOwned,
        Self::ValueRequired,
        Self::ItemComplete,
        Self::ChecklistExists,
        Self::NotAgentCompletable,
        Self::DependencyCycle,
        Self::TooManyDependencies,
        Self::WaitingOnDependency,
        Self::InvalidTimeBox,
        Self::InvalidAlarm,
        Self::NotAssignee,
        Self::ReadOnlyRole,
        Self::InvalidAssignee,
        Self::NoTimeBox,
        Self::MomentPassed,
    ];

    /// The wire name of the code.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidInput => "invalid_input",
            Self::TooLarge => "too_large",
            Self::UnknownItem => "unknown_item",
            Self::ItemRemoved => "item_removed",
            Self::Conflict => "conflict",
            Self::ItemChanged => "item_changed",
            Self::DeveloperItem => "developer_item",
            Self::FieldLocked => "field_locked",
            Self::HumanOwned => "human_owned",
            Self::ValueRequired => "value_required",
            Self::ItemComplete => "item_complete",
            Self::ChecklistExists => "checklist_exists",
            Self::NotAgentCompletable => "not_agent_completable",
            Self::DependencyCycle => "dependency_cycle",
            Self::TooManyDependencies => "too_many_dependencies",
            Self::WaitingOnDependency => "waiting_on_dependency",
            Self::InvalidTimeBox => "invalid_time_box",
            Self::InvalidAlarm => "invalid_alarm",
            Self::NotAssignee => "not_assignee",
            Self::ReadOnlyRole => "read_only_role",
            Self::InvalidAssignee => "invalid_assignee",
            Self::NoTimeBox => "no_time_box",
            Self::MomentPassed => "moment_passed",
        }
    }
}

/// `field` names the offending field for `too_large` and `invalid_input`; `item_ids` names the
/// items behind an item-level error (`conflict` lists every conflicting one).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChecklistError {
    pub code: ErrorCode,
    pub field: Option<&'static str>,
    pub item_ids: Vec<String>,
}

impl ChecklistError {
    /// An error with no extra detail.
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            field: None,
            item_ids: Vec::new(),
        }
    }

    /// An error naming the offending field.
    pub fn field(code: ErrorCode, field: &'static str) -> Self {
        Self {
            field: Some(field),
            ..Self::new(code)
        }
    }

    /// An error naming one item.
    pub fn item(code: ErrorCode, id: &str) -> Self {
        Self::items(code, vec![id.to_string()])
    }

    /// An error naming several items.
    pub fn items(code: ErrorCode, item_ids: Vec<String>) -> Self {
        Self {
            item_ids,
            ..Self::new(code)
        }
    }
}

impl From<FieldError> for ChecklistError {
    fn from(e: FieldError) -> Self {
        let code = match e.kind {
            FieldErrorKind::TooLarge => ErrorCode::TooLarge,
            FieldErrorKind::InvalidInput => ErrorCode::InvalidInput,
        };
        Self::field(code, e.field.name())
    }
}

/// An item to add, as supplied by the caller.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewItem {
    pub text: String,
    pub owner: Option<ItemOwner>,
    pub requires_value: Option<bool>,
    pub agent_completable: Option<bool>,
    pub group: Option<String>,
    pub depends_on: Option<Vec<String>>,
    pub time_box: Option<Value>,
    pub alarm: Option<Value>,
    /// The Manager Session that owns the step; the Director's own tree list leaves it out.
    pub assignee: Option<String>,
    /// Decoded only so it can be refused: the scheduled run is set by `setAutoRun`, by the
    /// developer alone.
    pub auto_run: Option<Value>,
}

/// `Edit` carries the fixed fields so the engines can answer `field_locked` for them instead of
/// the decoder rejecting them as unknown keys.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
/// One decoded edit operation on a checklist.
pub enum ChecklistOp {
    Add {
        after: Option<String>,
        item: NewItem,
    },
    Edit {
        id: String,
        text: Option<String>,
        group: Option<String>,
        owner: Option<ItemOwner>,
        requires_value: Option<bool>,
        agent_completable: Option<bool>,
        depends_on: Option<Vec<String>>,
        time_box: Option<Value>,
        alarm: Option<Value>,
        auto_run: Option<Value>,
    },
    Move {
        id: String,
        after: Option<String>,
    },
    Remove {
        id: String,
    },
    SetStatus {
        id: String,
        status: ItemStatus,
    },
    SetValue {
        id: String,
        value: String,
    },
    /// `assignee: null` clears the step back to the Director. The key is required so a dropped
    /// field cannot clear an assignment by accident.
    Assign {
        id: String,
        #[serde(deserialize_with = "nullable")]
        assignee: Option<String>,
    },
    /// Only the developer sets the scheduled run; `null` turns it off. The key is required, as
    /// for `assign`.
    SetAutoRun {
        id: String,
        #[serde(deserialize_with = "nullable")]
        auto_run: Option<AutoRun>,
    },
}

/// Makes a present-but-null key distinct from a missing one, which serde's `Option` would merge.
fn nullable<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(d)
}

impl ChecklistOp {
    /// The existing item the op acts on; `add` acts on none.
    pub fn target_id(&self) -> Option<&str> {
        match self {
            Self::Add { .. } => None,
            Self::Edit { id, .. }
            | Self::Move { id, .. }
            | Self::Remove { id }
            | Self::SetStatus { id, .. }
            | Self::SetValue { id, .. }
            | Self::Assign { id, .. }
            | Self::SetAutoRun { id, .. } => Some(id),
        }
    }
}

/// Decodes a JSON op, rejecting unknown kinds and owners.
pub fn decode_op(value: &Value) -> Result<ChecklistOp, ChecklistError> {
    ChecklistOp::deserialize(value)
        .map_err(|_| ChecklistError::field(ErrorCode::InvalidInput, "op"))
}

/// Rejects an empty or oversize op batch.
pub fn check_op_count(count: usize) -> Result<(), ChecklistError> {
    if count == 0 {
        return Err(ChecklistError::field(ErrorCode::InvalidInput, "ops"));
    }
    if count > MAX_OPS {
        return Err(ChecklistError::field(ErrorCode::TooLarge, "ops"));
    }
    Ok(())
}

/// The count is checked before any op is decoded, so an oversized call is `too_large` even when
/// its tail would not decode.
pub fn decode_ops(values: &[Value]) -> Result<Vec<ChecklistOp>, ChecklistError> {
    check_op_count(values.len())?;
    values.iter().map(decode_op).collect()
}

/// The result of an accepted call: the new checklist and the ids it assigned, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Applied {
    pub checklist: Checklist,
    pub added_ids: Vec<String>,
    /// What changed for the scheduled run, for the caller that holds the timers.
    pub reconciled: Reconciled,
}

/// One bump per accepted call: every op of an update shares the revision.
pub fn bump_rev(list: &mut Checklist) -> u64 {
    list.rev += 1;
    list.rev
}

/// Marks an item as changed at a revision by the given actor.
pub fn stamp(item: &mut ChecklistItem, rev: u64, actor: Actor) {
    item.rev = rev;
    item.updated_by = actor;
}

/// Reopening is one gesture, not a free status pick: the item returns to where it was, so the
/// requested non-complete status is not used. `previous_status` is kept on every other move.
pub fn set_status(item: &mut ChecklistItem, status: ItemStatus, rev: u64, actor: Actor) {
    let was = item.status;
    if status == ItemStatus::Complete {
        if was != ItemStatus::Complete {
            item.previous_status = Some(was);
        }
        item.status = ItemStatus::Complete;
        item.completed_by = Some(actor);
    } else if was == ItemStatus::Complete {
        item.status = item.previous_status.take().unwrap_or(ItemStatus::Upcoming);
        item.completed_by = None;
    } else {
        item.status = status;
    }
    stamp_times(item, was, now_iso8601);
    item.status_rev = rev;
    stamp(item, rev, actor);
}

/// Keeps `startedAt` and `completedAt` in step with a status that just changed from `was`:
/// entering `in_progress` starts a new stretch, so a reopened step that goes back to work restarts
/// its clock; leaving it for anything but `complete` drops the stretch; `complete` keeps it so the
/// time taken can be read. `now` is the clock, so a test can pin the stamp.
pub fn stamp_times(item: &mut ChecklistItem, was: ItemStatus, now: impl FnOnce() -> String) {
    let status = item.status;
    if status == was {
        return;
    }
    match status {
        ItemStatus::InProgress => item.started_at = Some(now()),
        ItemStatus::Complete => item.completed_at = Some(now()),
        _ => item.started_at = None,
    }
    if status != ItemStatus::Complete {
        item.completed_at = None;
    }
}

/// `unknown_item` for an id that never existed, `item_removed` for a retired one. The counter
/// decides, because the removed list is capped and pruned.
pub fn find(list: &Checklist, id: &str) -> Result<usize, ChecklistError> {
    if let Some(i) = list.items.iter().position(|item| item.id == id) {
        return Ok(i);
    }
    let retired = id
        .strip_prefix('i')
        .and_then(|n| n.parse::<u64>().ok())
        .is_some_and(|n| n >= 1 && n < list.next_item_seq && format!("i{n}") == id);
    let code = if retired {
        ErrorCode::ItemRemoved
    } else {
        ErrorCode::UnknownItem
    };
    Err(ChecklistError::item(code, id))
}

fn checked_text(text: &str) -> Result<(), ChecklistError> {
    validate(Field::Text, text)?;
    if text.is_empty() {
        return Err(ChecklistError::field(ErrorCode::InvalidInput, "text"));
    }
    Ok(())
}

/// `actor` picks the default owner: what the agent adds is its own work, what the developer adds
/// is theirs.
pub fn add_item(
    list: &mut Checklist,
    after: Option<&str>,
    new: &NewItem,
    rev: u64,
    actor: Actor,
) -> Result<String, ChecklistError> {
    if list.items.len() >= MAX_ITEMS {
        return Err(ChecklistError::field(ErrorCode::TooLarge, "items"));
    }
    if new.auto_run.is_some() {
        return Err(ChecklistError::field(ErrorCode::FieldLocked, "autoRun"));
    }
    checked_text(&new.text)?;
    if let Some(group) = &new.group {
        validate(Field::Group, group)?;
    }
    let depends_on = match &new.depends_on {
        Some(ids) => validate_depends_on(list, None, ids)?,
        None => Vec::new(),
    };
    let time = validate_time_fields(new.time_box.as_ref(), new.alarm.as_ref())?;
    let at = match after {
        Some(anchor) => find(list, anchor)? + 1,
        None => list.items.len(),
    };
    let id = take_item_id(list);
    let owner = new.owner.unwrap_or(match actor {
        Actor::Agent => ItemOwner::Agent,
        Actor::Developer => ItemOwner::Human,
    });
    let mut item = ChecklistItem {
        id: id.clone(),
        text: new.text.clone(),
        status: ItemStatus::Upcoming,
        previous_status: None,
        owner,
        requires_value: new.requires_value.unwrap_or(false),
        value: None,
        value_by: None,
        agent_completable: new.agent_completable.unwrap_or(true),
        group: new.group.clone(),
        rev,
        status_rev: rev,
        created_by: actor,
        updated_by: actor,
        completed_by: None,
        edited_by_developer: false,
        last_developer_ops: Vec::new(),
        depends_on,
        waiting_on: Vec::new(),
        time_box: None,
        alarm: None,
        started_at: None,
        completed_at: None,
        assignee: new.assignee.clone(),
        updated_by_session: None,
        auto_run: None,
    };
    time.apply(&mut item, actor);
    list.items.insert(at, item);
    Ok(id)
}

/// A key present in an `edit` is a change attempt even when it repeats the stored value, so the
/// caller cannot probe which values are stored.
pub fn reject_locked(op: &ChecklistOp) -> Result<(), ChecklistError> {
    let ChecklistOp::Edit {
        owner,
        requires_value,
        agent_completable,
        auto_run,
        ..
    } = op
    else {
        return Ok(());
    };
    let locked = if owner.is_some() {
        "owner"
    } else if requires_value.is_some() {
        "requiresValue"
    } else if agent_completable.is_some() {
        "agentCompletable"
    } else if auto_run.is_some() {
        "autoRun"
    } else {
        return Ok(());
    };
    Err(ChecklistError::field(ErrorCode::FieldLocked, locked))
}

/// Returns the names of the fields the edit changed, for the developer's change record.
/// `depends_on` replaces the whole list and `[]` clears it.
pub fn edit_item(
    list: &mut Checklist,
    id: &str,
    fields: EditFields<'_>,
    rev: u64,
    actor: Actor,
) -> Result<Vec<String>, ChecklistError> {
    let EditFields {
        text,
        group,
        depends_on,
        time_box,
        alarm,
    } = fields;
    let at = find(list, id)?;
    if text.is_none()
        && group.is_none()
        && depends_on.is_none()
        && time_box.is_none()
        && alarm.is_none()
    {
        return Err(ChecklistError::field(ErrorCode::InvalidInput, "edit"));
    }
    if let Some(text) = text {
        checked_text(text)?;
    }
    if let Some(group) = group {
        validate(Field::Group, group)?;
    }
    let depends_on = depends_on
        .map(|ids| validate_depends_on(list, Some(id), ids))
        .transpose()?;
    let time = validate_time_fields(time_box, alarm)?;
    let item = &mut list.items[at];
    let mut changed = Vec::new();
    if let Some(text) = text {
        item.text = text.to_string();
        changed.push("text".to_string());
    }
    if let Some(group) = group {
        item.group = Some(group.to_string());
        changed.push("group".to_string());
    }
    if let Some(depends_on) = depends_on {
        item.depends_on = depends_on;
        changed.push("dependsOn".to_string());
    }
    changed.extend(time.apply(item, actor).into_iter().map(str::to_string));
    stamp(item, rev, actor);
    Ok(changed)
}

/// The fields an `edit` may change, borrowed from the op. `time_box` and `alarm` are raw JSON so
/// `time_box_ops` can refuse an unknown shape with its own code.
#[derive(Clone, Copy, Default)]
pub struct EditFields<'a> {
    pub text: Option<&'a str>,
    pub group: Option<&'a str>,
    pub depends_on: Option<&'a [String]>,
    pub time_box: Option<&'a Value>,
    pub alarm: Option<&'a Value>,
}

/// With no `after` the item goes to the end, as `add` does. An anchor that is the item itself has
/// no meaning.
pub fn move_item(
    list: &mut Checklist,
    id: &str,
    after: Option<&str>,
    rev: u64,
    actor: Actor,
) -> Result<(), ChecklistError> {
    let from = find(list, id)?;
    let anchor = after.map(|a| find(list, a)).transpose()?;
    if anchor == Some(from) {
        return Err(ChecklistError::field(ErrorCode::InvalidInput, "after"));
    }
    let mut item = list.items.remove(from);
    stamp(&mut item, rev, actor);
    let at = match anchor {
        Some(a) if a > from => a,
        Some(a) => a + 1,
        None => list.items.len(),
    };
    list.items.insert(at, item);
    Ok(())
}

/// The id is retired by the counter; this entry only feeds `userChanges`, so the oldest one is
/// dropped at the cap. Returns the dependents whose `dependsOn` lost the id.
pub fn remove_item(
    list: &mut Checklist,
    id: &str,
    rev: u64,
    actor: Actor,
) -> Result<Vec<String>, ChecklistError> {
    let at = find(list, id)?;
    list.items.remove(at);
    list.removed.push(RemovedEntry {
        id: id.to_string(),
        rev,
        by: actor,
    });
    if list.removed.len() > MAX_REMOVED {
        list.removed.remove(0);
    }
    Ok(clear_dependency(list, id, rev, actor))
}

/// An empty value clears it.
pub fn set_value(
    item: &mut ChecklistItem,
    value: &str,
    rev: u64,
    actor: Actor,
) -> Result<(), ChecklistError> {
    validate(Field::Value, value)?;
    if value.is_empty() {
        item.value = None;
        item.value_by = None;
    } else {
        item.value = Some(value.to_string());
        item.value_by = Some(actor);
    }
    stamp(item, rev, actor);
    Ok(())
}

#[cfg(test)]
#[path = "ops.test.rs"]
mod tests;
