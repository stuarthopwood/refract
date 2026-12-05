// IPC handler for `settings.setDirectorMcpAllow`. Own file to respect the 600-line cap.
use serde_json::Value;

use super::{AppState, Dispatcher, HandlerFuture, IpcError};
use crate::omp::director_overlay::MCP_PREFIX;

const METHOD: &str = "settings.setDirectorMcpAllow"; // Same literal as `register`, which the parity check reads.
const MAX_NAMES: usize = 500;
const MAX_NAME_LEN: usize = 256;

pub fn register(d: &mut Dispatcher) {
    d.register(
        "settings.setDirectorMcpAllow",
        settings_set_director_mcp_allow,
    );
}

fn invalid(detail: String) -> IpcError {
    IpcError::new("invalid-argument", format!("{METHOD}: {detail}"))
}

/// The list as sent: every entry an exact MCP tool name. The store trims and drops repeats.
fn require_names(args: &[Value]) -> Result<Vec<String>, IpcError> {
    let list = args
        .first()
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("`names` must be an array of strings".to_string()))?;
    if list.len() > MAX_NAMES {
        return Err(invalid(format!("at most {MAX_NAMES} names")));
    }
    list.iter()
        .map(|entry| {
            let name = entry
                .as_str()
                .ok_or_else(|| invalid("every name must be a string".to_string()))?
                .trim();
            if !name.starts_with(MCP_PREFIX) || name.len() > MAX_NAME_LEN {
                return Err(invalid(format!(
                    "`{name}` is not an exact `{MCP_PREFIX}` tool name of at most {MAX_NAME_LEN} characters"
                )));
            }
            Ok(name.to_string())
        })
        .collect()
}

pub fn settings_set_director_mcp_allow(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let names = require_names(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_director_mcp_allow(names)
            .await
            .map_err(|err| IpcError::new("git-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
#[path = "settings_director_mcp_allow.test.rs"]
mod tests;
