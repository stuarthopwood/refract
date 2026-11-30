// IPC handler for `settings.setIdleStopMinutes` (#846, spec 145). Own file for the 600-line cap (#806).
use serde_json::Value;

use super::{AppState, Dispatcher, HandlerFuture, IpcError};
use crate::store::settings::idle_stop::valid_idle_stop_minutes;

const CHANNEL: &str = "settings.setIdleStopMinutes";

pub fn register(d: &mut Dispatcher) {
    d.register(
        "settings.setIdleStopMinutes",
        settings_set_idle_stop_minutes,
    );
}

fn invalid(detail: &str) -> IpcError {
    IpcError::new("invalid-argument", format!("{CHANNEL} expects {detail}"))
}

/// `null` is Never; any other value must be a whole number of minutes from 5 to 10080.
fn minutes_arg(args: &[Value]) -> Result<Option<u32>, IpcError> {
    let minutes = match args.first() {
        Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_u64()
                .and_then(|m| u32::try_from(m).ok())
                .ok_or_else(|| invalid("null or a whole number of minutes"))?,
        ),
        None => return Err(invalid("a minutes argument")),
    };
    if valid_idle_stop_minutes(minutes) {
        Ok(minutes)
    } else {
        Err(invalid("minutes from 5 to 10080"))
    }
}

pub fn settings_set_idle_stop_minutes(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let minutes = minutes_arg(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_idle_stop_minutes(minutes)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}
