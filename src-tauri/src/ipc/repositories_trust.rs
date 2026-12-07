// `repositories.setTrusted`: the developer's consent to load a Project's agent configuration
// (FR-605). Kept apart from `repositories.rs` (#806). A running Session keeps the launch it
// started with; the next launch reads the new decision.

use serde_json::Value;

use super::{arg_str, invalid_argument, map_registry_error, AppState, Dispatcher, HandlerFuture};

pub fn register(d: &mut Dispatcher) {
    d.register("repositories.setTrusted", repositories_set_trusted);
}

/// Returns the plain registry shape; the renderer merges its own remote back in.
pub fn repositories_set_trusted(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let usage = "repositories.setTrusted expects (id, trusted: boolean)";
        let id = arg_str(&args, 0).ok_or_else(|| invalid_argument(usage))?;
        let trusted = args
            .get(1)
            .and_then(Value::as_bool)
            .ok_or_else(|| invalid_argument(usage))?;
        let updated = state
            .registry
            .lock()
            .await
            .update_repository_trusted(id, trusted)
            .await
            .map_err(map_registry_error)?;
        state.session_manager.notify_list_changed();
        Ok(serde_json::to_value(&updated).expect("Repository is always JSON-serialisable"))
    })
}

#[cfg(test)]
#[path = "repositories_trust.test.rs"]
mod tests;
