// IPC handler for `settings.setPersonalAgentOrb(placement, enabled)` (#2061).
use serde_json::Value;

use super::settings::require_bool;
use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

const CHANNEL: &str = "settings.setPersonalAgentOrb";
const PLACEMENTS: [&str; 3] = ["chat", "composer", "row"];

pub fn register(d: &mut Dispatcher) {
    d.register(CHANNEL, settings_set_personal_agent_orb);
}

/// An unknown placement or a non-boolean flag is an invalid-argument error, never coerced.
fn parse_args(args: &[Value]) -> Result<(String, bool), IpcError> {
    let placement = match arg_str(args, 0) {
        Some(placement) if PLACEMENTS.contains(&placement) => placement.to_string(),
        _ => {
            return Err(invalid_argument(format!(
                "{CHANNEL} expects placement 'chat' | 'composer' | 'row'"
            )))
        }
    };
    let enabled = require_bool(args, 1, CHANNEL, "enabled")?;
    Ok((placement, enabled))
}

pub fn settings_set_personal_agent_orb(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (placement, enabled) = parse_args(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_orb(&placement, enabled)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_each_known_placement_with_a_boolean() {
        for placement in PLACEMENTS {
            assert_eq!(
                parse_args(&[json!(placement), json!(false)]).unwrap(),
                (placement.to_string(), false)
            );
        }
    }

    #[test]
    fn rejects_an_unknown_placement_a_non_boolean_and_missing_arguments() {
        assert!(parse_args(&[json!("sidebar"), json!(true)]).is_err());
        assert!(parse_args(&[json!(1), json!(true)]).is_err());
        assert!(parse_args(&[json!("row"), json!("true")]).is_err());
        assert!(parse_args(&[json!("row")]).is_err());
        assert!(parse_args(&[]).is_err());
    }
}
