// IPC handler for `settings.setPersonalAgentMessageable(enabled)`.
use serde_json::Value;

use super::settings::require_bool;
use super::{AppState, Dispatcher, HandlerFuture, IpcError};

const CHANNEL: &str = "settings.setPersonalAgentMessageable";

pub fn register(d: &mut Dispatcher) {
    // A string literal, so scripts/check-parity.mjs can see the registration.
    d.register(
        "settings.setPersonalAgentMessageable",
        settings_set_personal_agent_messageable,
    );
}

/// A non-boolean argument is an invalid-argument error, never coerced.
fn enabled_arg(args: &[Value]) -> Result<bool, IpcError> {
    require_bool(args, 0, CHANNEL, "enabled")
}

pub fn settings_set_personal_agent_messageable(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = enabled_arg(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_messageable(enabled)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
#[path = "settings_personal_agent_messageable.test.rs"]
mod tests;
