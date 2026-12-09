// IPC handler for `settings.setAutoHandoff` (#2670). Own file to respect the 600-line cap (#806).
use serde_json::Value;

use super::settings::require_bool;
use super::{AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setAutoHandoff", settings_set_auto_handoff);
}

pub fn settings_set_auto_handoff(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = require_bool(&args, 0, "settings.setAutoHandoff", "enabled")?;
        let value = state
            .settings
            .lock()
            .await
            .set_auto_handoff(enabled)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
#[path = "settings_auto_handoff.test.rs"]
mod tests;
