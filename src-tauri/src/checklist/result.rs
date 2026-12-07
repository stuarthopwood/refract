// Result and error shaping for `refract_checklist`. A result that reaches
// `MAX_RESULT_BYTES` is dropped whole by the router, `userChanges` included, so every field is
// capped and every list stops at a byte budget with an overflow flag.

use serde::Serialize;
use serde_json::{json, Map, Value};

use super::auto_run;
use super::changes::{ChangeSet, PeerChange, PeerSet, UserChange};
use super::model::{Checklist, ChecklistItem, ItemStatus, TimerEntry};
use super::ops::{ChecklistError, ErrorCode};
use super::time_box;
use super::tree::Role;

/// Total byte budget of a tool result.
pub const RESULT_BUDGET_BYTES: usize = 7168;
/// The `items` list's share of `RESULT_BUDGET_BYTES` after the worst-case header, ids and changes.
pub const ITEMS_BUDGET_BYTES: usize = 3948;
/// Bytes of item text shown before it is cut.
pub const TEXT_PREVIEW_BYTES: usize = 60;
/// Byte cap for an error message.
pub const MAX_MESSAGE_BYTES: usize = 160;

fn tag<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).unwrap_or(Value::Null)
}

fn preview(text: &str) -> (&str, bool) {
    if text.len() <= TEXT_PREVIEW_BYTES {
        return (text, false);
    }
    let mut end = TEXT_PREVIEW_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (&text[..end], true)
}

/// What the clock says about a step's box, read from the same engine the scheduler uses. `raw` adds
/// the stored fields a compact item otherwise leaves out; a full item already carries them.
fn insert_time(out: &mut Map<String, Value>, item: &ChecklistItem, now_ms: i64, raw: bool) {
    if item.time_box.is_some() {
        if raw {
            out.insert("timeBox".into(), tag(&item.time_box));
            if item.alarm.is_some() {
                out.insert("alarm".into(), tag(&item.alarm));
            }
            if let Some(at) = &item.started_at {
                out.insert("startedAt".into(), json!(at));
            }
            if let Some(at) = &item.completed_at {
                out.insert("completedAt".into(), json!(at));
            }
        }
        if let Some(due) = time_box::due_at(item) {
            out.insert("dueAt".into(), json!(time_box::iso(due)));
        }
        out.insert(
            "timeState".into(),
            json!(time_box::state(item, now_ms).as_str()),
        );
    }
    if item.status == ItemStatus::Complete {
        if let Some(seconds) = time_box::time_taken_seconds(item) {
            out.insert("timeTakenSeconds".into(), json!(seconds));
        }
    }
}

/// A value is never inlined, only its presence and size; `get { itemId }` reads it whole.
pub fn compact_item(item: &ChecklistItem, now_ms: i64) -> Value {
    let (text, truncated) = preview(&item.text);
    let mut out = Map::new();
    out.insert("id".into(), json!(item.id));
    out.insert("status".into(), tag(&item.status));
    out.insert("rev".into(), json!(item.rev));
    out.insert("text".into(), json!(text));
    if truncated {
        out.insert("textTruncated".into(), json!(true));
    }
    out.insert("owner".into(), tag(&item.owner));
    out.insert("requiresValue".into(), json!(item.requires_value));
    out.insert("agentCompletable".into(), json!(item.agent_completable));
    out.insert("hasValue".into(), json!(item.value.is_some()));
    if let Some(value) = &item.value {
        out.insert("valueBytes".into(), json!(value.len()));
    }
    out.insert("updatedBy".into(), tag(&item.updated_by));
    out.insert("editedByDeveloper".into(), json!(item.edited_by_developer));
    insert_time(&mut out, item, now_ms, true);
    Value::Object(out)
}

/// The stored item for `get { full }` and `get { itemId }`, less the change record the agent
/// reads through `userChanges` instead.
pub fn full_item(item: &ChecklistItem, now_ms: i64) -> Value {
    let mut value = tag(item);
    if let Some(map) = value.as_object_mut() {
        insert_time(map, item, now_ms, false);
        map.remove("lastDeveloperOps");
        map.remove("statusRev");
        // A tree caller gets `assignee` back from `page`; the rest never reaches the agent.
        map.remove("assignee");
        map.remove("updatedBySession");
    }
    value
}

/// Fills by bytes, not count, and always returns the first item: one full item fits the budget.
pub fn items_page(items: &[&ChecklistItem], full: bool, now_ms: i64) -> (Vec<Value>, bool) {
    page(items, full, now_ms, None, false, ITEMS_BUDGET_BYTES)
}

/// A step with a scheduled run shows it and where it stands; a step without one shows neither, so
/// a missing `autoRunState` means no run. `timers` is the file's run stamps.
fn insert_auto_run(
    value: &mut Value,
    item: &ChecklistItem,
    timers: &[TimerEntry],
    now_ms: i64,
    list_id: &str,
) {
    let (Some(run), Some(map)) = (&item.auto_run, value.as_object_mut()) else {
        return;
    };
    let entry = timers
        .iter()
        .find(|e| e.checklist_id == list_id && e.item_id == item.id);
    map.insert("autoRun".into(), tag(run));
    map.insert(
        "autoRunState".into(),
        tag(&auto_run::state(item, entry, now_ms)),
    );
}

/// `tree` adds each item's `assignee`, which a Session outside a Director tree never sees; the
/// bytes it adds are charged to `budget` like any other item field. `runs` is the list id and the
/// file's run stamps; `None` leaves the scheduled-run fields out.
fn page(
    items: &[&ChecklistItem],
    full: bool,
    now_ms: i64,
    runs: Option<(&str, &[TimerEntry])>,
    tree: bool,
    budget: usize,
) -> (Vec<Value>, bool) {
    let mut page = Vec::new();
    let mut used = 0;
    for item in items {
        let mut value = if full {
            full_item(item, now_ms)
        } else {
            compact_item(item, now_ms)
        };
        if let (true, Some(assignee), Some(map)) = (tree, &item.assignee, value.as_object_mut()) {
            map.insert("assignee".into(), json!(assignee));
        }
        if let Some((list_id, timers)) = runs {
            insert_auto_run(&mut value, item, timers, now_ms, list_id);
        }
        let size = value.to_string().len() + usize::from(!page.is_empty());
        if !page.is_empty() && used + size > budget {
            return (page, true);
        }
        used += size;
        page.push(value);
    }
    (page, false)
}

fn change_json(change: &UserChange) -> Value {
    let mut out = Map::new();
    out.insert("rev".into(), json!(change.rev));
    out.insert("itemId".into(), json!(change.item_id));
    out.insert("op".into(), tag(&change.op));
    out.insert("by".into(), json!("developer"));
    if let Some(status) = change.status {
        out.insert("status".into(), tag(&status));
    }
    if let Some(bytes) = change.value_bytes {
        out.insert("valueBytes".into(), json!(bytes));
    }
    if !change.fields.is_empty() {
        out.insert("fields".into(), json!(change.fields));
    }
    Value::Object(out)
}

/// A caller in a Director tree's shared list: the role it holds there and the steps other
/// Sessions' agents changed since it last saw the list, read before a plain `get` moves its
/// watermark.
pub struct TreeView {
    pub role: Role,
    pub peers: PeerSet,
}

/// Everything build_result needs to render a result.
pub struct ResultInput<'a> {
    pub list: &'a Checklist,
    pub duplicate: bool,
    /// `("ids", ..)` for `create`, `("addedIds", ..)` for `update`: every id the call assigned.
    pub assigned: Option<(&'static str, &'a [String])>,
    pub items: Vec<&'a ChecklistItem>,
    pub full: bool,
    /// The instant `timeState` is read at.
    pub now_ms: i64,
    pub changes: &'a ChangeSet,
    /// `None` for a Session with its own list, whose result carries none of the tree fields.
    pub tree: Option<TreeView>,
    /// The file's run stamps, so each step with a scheduled run reports where it stands; `None`
    /// leaves those fields out.
    pub timers: Option<&'a [TimerEntry]>,
}

fn peer_json(change: &PeerChange) -> Value {
    json!({
        "rev": change.rev,
        "itemId": change.item_id,
        "by": change.by,
        "status": tag(&change.status),
    })
}

/// What only a tree caller is told: its role and the steps other Sessions' agents changed.
fn tree_fields(tree: &TreeView) -> Map<String, Value> {
    let peers = &tree.peers;
    let mut out = Map::new();
    out.insert("role".into(), json!(tree.role.as_str()));
    out.insert(
        "peerChanges".into(),
        Value::Array(peers.changes.iter().map(peer_json).collect()),
    );
    out.insert("morePeerChanges".into(), json!(peers.more));
    out
}

/// Renders a bounded result for the agent from the checklist and changes.
pub fn build_result(input: &ResultInput) -> Value {
    let list = input.list;
    let tree = input.tree.as_ref().map(tree_fields);
    // The tree fields come out of the items' share, so the result never outgrows its budget.
    let charged = tree.as_ref().map_or(0, |fields| {
        serde_json::to_string(fields).map_or(0, |s| s.len())
    });
    let (items, more_items) = page(
        &input.items,
        input.full,
        input.now_ms,
        input.timers.map(|timers| (list.id.as_str(), timers)),
        input.tree.is_some(),
        ITEMS_BUDGET_BYTES.saturating_sub(charged),
    );
    let mut out = Map::new();
    out.insert("checklistId".into(), json!(list.id));
    out.insert("rev".into(), json!(list.rev));
    out.insert("seenRev".into(), json!(input.changes.seen_rev));
    out.insert("title".into(), json!(list.title));
    out.insert("state".into(), json!("active"));
    out.insert("itemCount".into(), json!(list.items.len()));
    out.insert("duplicate".into(), json!(input.duplicate));
    if let Some((key, ids)) = input.assigned {
        out.insert(key.into(), json!(ids));
    }
    out.insert("items".into(), Value::Array(items));
    out.insert("moreItems".into(), json!(more_items));
    out.insert(
        "userChanges".into(),
        Value::Array(input.changes.changes.iter().map(change_json).collect()),
    );
    out.insert("moreChanges".into(), json!(input.changes.more));
    out.extend(tree.into_iter().flatten());
    Value::Object(out)
}

/// `get` with no active checklist.
pub fn none_result() -> Value {
    json!({ "state": "none" })
}

/// Every message names the next step, and stays under `MAX_MESSAGE_BYTES` for the header budget.
pub fn message(code: ErrorCode) -> &'static str {
    match code {
        ErrorCode::InvalidInput => "A field is missing or not allowed. Fix the named field and call again.",
        ErrorCode::TooLarge => "A field or list is over its size limit. Shorten the named field or split the call.",
        ErrorCode::UnknownItem => "No such item id exists in this checklist. Use an id from the items listed here.",
        ErrorCode::ItemRemoved => "That item was removed and its id is retired. Use an id from the items listed here.",
        ErrorCode::Conflict => "Items changed after your baseRev. Nothing was applied; re-plan from the items listed here.",
        ErrorCode::ItemChanged => "The agent changed this item after the developer's baseRev. Nothing was applied.",
        ErrorCode::DeveloperItem => "The developer owns this item or its value. You cannot edit, remove or overwrite it.",
        ErrorCode::FieldLocked => "owner, requiresValue and agentCompletable are fixed at creation, and autoRun is the developer's alone. Leave them as they are.",
        ErrorCode::HumanOwned => "This item belongs to the developer. Only they can complete it.",
        ErrorCode::ValueRequired => "This item needs a value set by the developer before it can be completed.",
        ErrorCode::ItemComplete => "A completed item is frozen for the agent. Only the developer can reopen it.",
        ErrorCode::ChecklistExists => "An unfinished checklist is active. Pass replace: true to archive it and start a new one.",
        ErrorCode::NotAgentCompletable => "The agent cannot be asked to complete this item: it is human-owned, not agent-completable, complete or already queued.",
        ErrorCode::DependencyCycle => "That dependency would make the items wait on each other. Drop one of the dependsOn ids named here.",
        ErrorCode::TooManyDependencies => "An item may depend on at most 10 others. Shorten dependsOn and call again.",
        ErrorCode::WaitingOnDependency => "The item waits on unfinished items. Finish the items it depends on first, or edit its dependsOn.",
        ErrorCode::InvalidTimeBox => "timeBox is not valid. Use {kind:\"duration\",minutes:1-10080}, {kind:\"due\",at}, {kind:\"window\",start,end} or {kind:\"none\"}.",
        ErrorCode::InvalidAlarm => "alarm is not valid. Use {on:boolean,warnMinutes:0-1440} or {kind:\"none\"}.",
        ErrorCode::NotAssignee => "That step is not assigned to your Session. Nothing was applied; change only your own steps.",
        ErrorCode::ReadOnlyRole => "Your Session's role cannot make this call. Ask the Director's Session to do it.",
        ErrorCode::InvalidAssignee => "assignee must be the id of a live Manager Session under this Director, or null to clear it.",
        ErrorCode::NoTimeBox => "A scheduled run needs the step to have a time box. Set one first.",
        ErrorCode::MomentPassed => "That moment has already passed. Use Run now to send the step to the agent immediately.",
    }
}

/// Lists the items the error is about when any still exist, else the first page of the checklist,
/// so the agent can re-plan without another `get`.
pub fn error_payload(err: &ChecklistError, list: Option<&Checklist>, now_ms: i64) -> Value {
    let mut error = Map::new();
    error.insert("code".into(), json!(err.code.as_str()));
    error.insert("message".into(), json!(message(err.code)));
    if let Some(field) = err.field {
        error.insert("field".into(), json!(field));
    }
    let mut out = Map::new();
    out.insert("error".into(), Value::Object(error));
    if let Some(list) = list {
        out.insert("checklistId".into(), json!(list.id));
        out.insert("rev".into(), json!(list.rev));
        let named: Vec<&ChecklistItem> = err
            .item_ids
            .iter()
            .filter_map(|id| list.items.iter().find(|i| &i.id == id))
            .collect();
        let shown = if named.is_empty() {
            list.items.iter().collect()
        } else {
            named
        };
        let (items, more) = items_page(&shown, false, now_ms);
        out.insert("items".into(), Value::Array(items));
        out.insert("moreItems".into(), json!(more));
    }
    Value::Object(out)
}

#[cfg(test)]
#[path = "result.test.rs"]
mod tests;
