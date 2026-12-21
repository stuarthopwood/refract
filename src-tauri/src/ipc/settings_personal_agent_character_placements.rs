// IPC handlers for `settings.setPersonalAgentCharacterPlacement(placement, enabled)` and
// `settings.setPersonalAgentCharacterSize(placement, size)`.
use serde_json::Value;

use super::settings::require_bool;
use super::{arg_str, invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::store::settings::personal_agent_character::placements::{CharacterSize, Placement};

const PLACEMENT_CHANNEL: &str = "settings.setPersonalAgentCharacterPlacement";
const SIZE_CHANNEL: &str = "settings.setPersonalAgentCharacterSize";

pub fn register(d: &mut Dispatcher) {
    // String literals, so scripts/check-parity.mjs can see the registrations.
    d.register(
        "settings.setPersonalAgentCharacterPlacement",
        settings_set_personal_agent_character_placement,
    );
    d.register(
        "settings.setPersonalAgentCharacterSize",
        settings_set_personal_agent_character_size,
    );
}

/// The corner's own switch is `settings.setPersonalAgentCharacter`, so only row and footer pass.
fn parse_placement_args(args: &[Value]) -> Result<(Placement, bool), IpcError> {
    let placement = arg_str(args, 0)
        .and_then(Placement::from_wire)
        .filter(|placement| *placement != Placement::Corner);
    let Some(placement) = placement else {
        return Err(invalid_argument(format!(
            "{PLACEMENT_CHANNEL} expects placement 'row' | 'footer'"
        )));
    };
    let enabled = require_bool(args, 1, PLACEMENT_CHANNEL, "enabled")?;
    Ok((placement, enabled))
}

fn parse_size_args(args: &[Value]) -> Result<(Placement, CharacterSize), IpcError> {
    let Some(placement) = arg_str(args, 0).and_then(Placement::from_wire) else {
        return Err(invalid_argument(format!(
            "{SIZE_CHANNEL} expects placement 'corner' | 'row' | 'footer'"
        )));
    };
    let Some(size) = arg_str(args, 1).and_then(CharacterSize::from_wire) else {
        return Err(invalid_argument(format!(
            "{SIZE_CHANNEL} expects size 'small' | 'medium' | 'large' | 'xlarge'"
        )));
    };
    if size == CharacterSize::Xlarge && placement != Placement::Corner {
        return Err(invalid_argument(format!(
            "{SIZE_CHANNEL} accepts size 'xlarge' for placement 'corner' only"
        )));
    }
    Ok((placement, size))
}

pub fn settings_set_personal_agent_character_placement(
    state: AppState,
    args: Vec<Value>,
) -> HandlerFuture {
    Box::pin(async move {
        let (placement, enabled) = parse_placement_args(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_character_placement(placement, enabled)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

pub fn settings_set_personal_agent_character_size(
    state: AppState,
    args: Vec<Value>,
) -> HandlerFuture {
    Box::pin(async move {
        let (placement, size) = parse_size_args(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_personal_agent_character_size(placement, size)
            .await
            .map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
#[path = "settings_personal_agent_character_placements.test.rs"]
mod tests;
