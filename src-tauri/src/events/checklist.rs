// The `checklist:update` bodies, kept out of `events.rs` to hold the line cap.

use serde_json::Value;

use crate::checklist::auto_run::checklist_json;
use crate::checklist::auto_run::AutoRunState;
use crate::checklist::model::{Actor, Checklist};

/// The `checklist:update` body: the whole checklist, so the renderer never merges. Writers race, so
/// payloads can arrive out of order: a consumer drops one whose `checklist.rev` is not above the
/// rev it already holds for that `checklistId`. `runs` is where each scheduled step's run stands,
/// read from the file when the write happened.
pub fn checklist_update_payload(
    session_id: &str,
    checklist: &Checklist,
    runs: &[(String, AutoRunState)],
    by: Actor,
    opened: bool,
) -> Value {
    let mut payload = serde_json::json!({
        "sessionId": session_id,
        "checklist": checklist_json(checklist, runs),
        "by": by,
    });
    if opened {
        payload["opened"] = serde_json::json!(true);
    }
    payload
}

/// One write, one payload per Session in `audience`: every Session that shows the list refetches
/// the same checklist at the same `rev`. Each Session's panel reads its own `sessionId`.
pub fn emit_checklist_update(
    emit: impl Fn(Value),
    audience: &[String],
    checklist: &Checklist,
    runs: &[(String, AutoRunState)],
    by: Actor,
    opened: bool,
) {
    for session_id in audience {
        emit(checklist_update_payload(
            session_id, checklist, runs, by, opened,
        ));
    }
}

#[cfg(test)]
#[path = "checklist.test.rs"]
mod tests;
