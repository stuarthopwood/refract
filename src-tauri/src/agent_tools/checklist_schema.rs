// `refract_checklist`: the tool's name, description and parameter schema. The Session and the
// checklist are never arguments; the handler takes the Session from the registry.

use serde_json::{json, Value};

pub const CHECKLIST: &str = "refract_checklist";

pub fn description() -> &'static str {
    "Keep the developer's checklist for this Session: a shared list of steps they can see, tick and \
add to. `create` starts one (give a unique `requestId`); `update` applies up to 20 ops all-or-none \
and needs `baseRev`; `get` reads it back, and a `get` without `baseRev` also marks the developer \
changes it lists as seen. Always call `get` before you edit a checklist you have not read in this \
run, and quote the `seenRev` of the last result, not `rev`, as `baseRev` on `update` and on a `get` \
that must not mark them seen, so developer changes in `userChanges` reach you. This checklist is \
your plan for the work: put your steps here, not in a private list. It does not replace the working \
mode's plan. Give the developer the items only they \
can do by setting `owner` to `human` when you create or add them (`agent` is the default, `either` \
lets both complete it). You cannot edit or remove what the developer wrote, or complete a step \
that is theirs. Keep it current in the same turn as the work: before you start a step, set it \
`in_progress` in its own update; set it `complete` once its work is verified; never jump from \
`upcoming` straight to `complete`. Set `blocked` when it stalls; add and remove steps as the scope \
changes, and before ending a turn make the checklist match what is done. A step you hand to a \
subagent is yours to update, from the subagent's result. A Director gives a step to a Manager with \
`assign`; a null `assignee` takes it back. \
A step cannot start while a step in its `dependsOn` is unfinished. Refract works out the Next step \
itself: set `next` only to override it. A `timeBox` (a duration that starts at `in_progress`, a due \
time or a window) puts a countdown on a step; the bell is off by default for steps you time, so set \
`alarm` only if the developer asked. If this Session is in plan mode \
and the call is refused or fails, leave plan mode to edit the checklist; the developer can still \
tick it in the panel."
}

fn owner() -> Value {
    json!({
        "type": "string",
        "enum": ["agent", "human", "either"],
        "description": "Who completes the item; default agent. Use human for steps only the developer can do."
    })
}

fn new_item() -> Value {
    json!({
        "type": "object",
        "properties": {
            "text": { "type": "string", "description": "What the step is." },
            "owner": owner(),
            "requiresValue": { "type": "boolean", "description": "The developer must supply a value before it can be completed." },
            "agentCompletable": { "type": "boolean", "description": "Marks a step the developer may ask you to finish with a \"complete this step\" send; it does not stop you setting it complete yourself." },
            "group": { "type": "string", "description": "Optional heading to group steps under." },
            "assignee": assignee(),
            "dependsOn": depends_on(),
            "timeBox": time_box(),
            "alarm": alarm()
        },
        "required": ["text"],
        "additionalProperties": false
    })
}

fn depends_on() -> Value {
    json!({
        "type": "array",
        "maxItems": crate::checklist::model::MAX_DEPENDS_ON,
        "items": { "type": "string" },
        "description": "Ids of steps that must be complete before this one starts; on an edit, [] clears them."
    })
}

fn time_box() -> Value {
    json!({
        "type": "object",
        "properties": {
            "kind": { "type": "string", "enum": ["duration", "due", "window", "none"] },
            "minutes": { "type": "integer", "minimum": 1, "description": "duration: minutes the step may run once in_progress." },
            "at": { "type": "string", "description": "due: an ISO 8601 UTC instant." },
            "start": { "type": "string", "description": "window: ISO 8601 UTC start." },
            "end": { "type": "string", "description": "window: ISO 8601 UTC end, after start." }
        },
        "required": ["kind"],
        "additionalProperties": false,
        "description": "A time box for the step; on an edit {\"kind\":\"none\"} clears it."
    })
}

fn alarm() -> Value {
    json!({
        "type": "object",
        "properties": {
            "kind": { "type": "string", "enum": ["none"], "description": "Only {\"kind\":\"none\"}: clears the bell." },
            "on": { "type": "boolean", "description": "Whether the bell rings." },
            "warnMinutes": { "type": "integer", "minimum": 0, "description": "Minutes before the due instant to warn; 0 for no warning." }
        },
        "additionalProperties": false,
        "description": "The step's bell. Off by default when you set a time box; the developer's own steps default on."
    })
}

fn assignee() -> Value {
    json!({
        "type": ["string", "null"],
        "description": "Director only: the Manager that owns the step; null leaves it with the Director."
    })
}

fn op() -> Value {
    json!({
        "type": "object",
        "properties": {
            "op": { "type": "string", "enum": ["add", "edit", "move", "remove", "setStatus", "setValue", "assign"] },
            "id": { "type": "string", "description": "Item id from a result; not used by add." },
            "after": { "type": "string", "description": "Item id to place this one after; omit for the end (add, move)." },
            "item": new_item(),
            "text": { "type": "string" },
            "owner": owner(),
            "requiresValue": { "type": "boolean" },
            "agentCompletable": { "type": "boolean" },
            "group": { "type": "string" },
            "assignee": assignee(),
            "dependsOn": depends_on(),
            "status": { "type": "string", "enum": ["upcoming", "next", "in_progress", "blocked", "complete"] },
            "value": { "type": "string" },
            "timeBox": time_box(),
            "alarm": alarm()
        },
        "required": ["op"],
        "additionalProperties": false
    })
}

pub fn parameters() -> Value {
    json!({
        "type": "object",
        "properties": {
            "action": { "type": "string", "enum": ["create", "update", "get"] },
            "requestId": { "type": "string", "description": "Unique per structural call (create, or an update that adds, moves or removes); a retry with the same id is not applied twice." },
            "title": { "type": "string", "description": "create: the checklist title." },
            "items": { "type": "array", "maxItems": 40, "items": new_item(), "description": "create: the starting items." },
            "replace": { "type": "boolean", "description": "create: archive an unfinished checklist and start this one." },
            "baseRev": { "type": "integer", "minimum": 0, "description": "update: the `seenRev` of the last result you saw. get: omit it to mark the listed developer changes as seen; quote the `seenRev` of the last result to leave them for a later call." },
            "ops": { "type": "array", "maxItems": crate::checklist::model::MAX_OPS, "items": op(), "description": "update: the ops, applied all or none." },
            "itemId": { "type": "string", "description": "get: read one item whole." },
            "full": { "type": "boolean", "description": "get: whole items instead of compact ones." },
            "after": { "type": "string", "description": "get: start the item list after this id." }
        },
        "required": ["action"],
        "additionalProperties": false
    })
}

#[cfg(test)]
#[path = "checklist_schema.test.rs"]
mod tests;
