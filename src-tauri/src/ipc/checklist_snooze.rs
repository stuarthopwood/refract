// `checklist.snooze`: the developer asks a step's alarm to sound again in 5 or 15 minutes. The saved
// instant lives in the file's `timers` and never touches `rev` (FR-652), so this is not an edit.

use serde_json::{json, Value};

use super::checklist::{live_session, store_error, AppHost, Host};
use super::{arg_str, invalid_argument, Dispatcher, HandlerFuture, IpcError};
use crate::checklist::alarms::{Clock, SystemClock};
use crate::checklist::result::message;
use crate::checklist::store::StoreError;
use crate::checklist::time_box::iso;
use crate::checklist::timers::snooze;

/// The only lengths the toast offers.
const SNOOZE_MINUTES: [u64; 2] = [5, 15];

/// Snoozes one step from `now_ms` and answers the instant it will sound.
pub async fn snooze_with(
    host: &impl Host,
    session_id: &str,
    checklist_id: &str,
    item_id: &str,
    minutes: u64,
    now_ms: i64,
) -> Result<Value, IpcError> {
    if !SNOOZE_MINUTES.contains(&minutes) {
        return Err(invalid_argument("minutes must be 5 or 15"));
    }
    let live = live_session(host, session_id).await?;
    let until = snooze(
        host.store(),
        live,
        checklist_id.to_string(),
        item_id.to_string(),
        minutes as u32,
        now_ms,
        host.emitter(),
    )
    .await
    .map_err(|e| match e {
        StoreError::Op(op) => IpcError::new(op.code.as_str(), message(op.code)),
        other => store_error(other, session_id),
    })?;
    Ok(json!({ "snoozedUntil": iso(until) }))
}

pub fn register(d: &mut Dispatcher) {
    d.register("checklist.snooze", checklist_snooze);
}

fn checklist_snooze(state: super::AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (Some(session_id), Some(checklist_id), Some(item_id), Some(minutes)) = (
            arg_str(&args, 0),
            arg_str(&args, 1),
            arg_str(&args, 2),
            args.get(3).and_then(Value::as_u64),
        ) else {
            return Err(invalid_argument(
                "checklist.snooze expects (sessionId, checklistId, itemId, minutes)",
            ));
        };
        let now_ms = SystemClock.now_ms();
        let host = AppHost { state: &state };
        snooze_with(&host, session_id, checklist_id, item_id, minutes, now_ms).await
    })
}

#[cfg(test)]
#[path = "checklist_snooze.test.rs"]
mod tests;
