// IPC handler for `settings.setChecklistShowCompleted`.
use serde_json::Value;

use super::settings::require_bool;
use super::{AppState, Dispatcher, HandlerFuture};

pub fn register(d: &mut Dispatcher) {
    d.register(
        "settings.setChecklistShowCompleted",
        settings_set_checklist_show_completed,
    );
}

pub fn settings_set_checklist_show_completed(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = require_bool(
            &args,
            0,
            "settings.setChecklistShowCompleted",
            "enabled",
        )?;
        let value = state
            .settings
            .lock()
            .await
            .set_checklist_show_completed(enabled)
            .await
            .map_err(|err| super::IpcError::new("git-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
#[path = "settings_checklist_show_completed.test.rs"]
mod tests;
