// IPC handlers for `settings.setVoiceInputEnabled`, `settings.setVoicePushToTalkKey` and
// `settings.setVoiceSendOnRelease` (#2500). Own file for the 600-line cap of `settings.rs`.
// Each takes one object argument, as the renderer bridge sends it.
use std::path::Path;

use serde_json::Value;

use crate::store::settings::voice::validate_chord;
use crate::voice::manifest::{self, Manifest};
use crate::voice::{model_dir, model_files_present};

use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setVoiceInputEnabled", set_voice_input_enabled);
    d.register("settings.setVoicePushToTalkKey", set_voice_push_to_talk_key);
    d.register("settings.setVoiceSendOnRelease", set_voice_send_on_release);
}

fn bool_field(channel: &str, args: &[Value], field: &str) -> Result<bool, IpcError> {
    args.first()
        .and_then(|payload| payload.get(field))
        .and_then(Value::as_bool)
        .ok_or_else(|| invalid_argument(format!("{channel} expects {{ {field}: boolean }}")))
}

/// Turning voice input on needs the model on disk; the downloader only renames a file into place
/// after it verified, so a full-size file under its final name is a verified one.
fn require_model(model_dir: &Path, manifest: &Manifest) -> Result<(), IpcError> {
    if model_files_present(model_dir, manifest) {
        Ok(())
    } else {
        Err(IpcError::new(
            "model_missing",
            "Download the speech model before turning voice input on",
        ))
    }
}

async fn finish(
    state: &AppState,
    saved: std::io::Result<crate::store::settings::Settings>,
) -> Result<Value, IpcError> {
    let settings = saved.map_err(|err| IpcError::new("settings-write-failed", err.to_string()))?;
    let value = serde_json::to_value(settings).expect("Settings is always JSON-serialisable");
    state.session_manager.emit_settings_changed(&value);
    Ok(value)
}

pub fn set_voice_input_enabled(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = bool_field("settings.setVoiceInputEnabled", &args, "enabled")?;
        if enabled {
            require_model(&model_dir(&state.data_dir), manifest::Manifest::pinned())?;
        }
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_input_enabled(enabled)
            .await;
        finish(&state, saved).await
    })
}

pub fn set_voice_push_to_talk_key(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let chord = args
            .first()
            .and_then(|payload| payload.get("chord"))
            .and_then(Value::as_str)
            .ok_or_else(|| {
                invalid_argument("settings.setVoicePushToTalkKey expects { chord: string }")
            })?;
        validate_chord(chord)
            .map_err(|why| invalid_argument(format!("settings.setVoicePushToTalkKey: {why}")))?;
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_push_to_talk_key(chord.to_string())
            .await;
        finish(&state, saved).await
    })
}

pub fn set_voice_send_on_release(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let enabled = bool_field("settings.setVoiceSendOnRelease", &args, "enabled")?;
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_send_on_release(enabled)
            .await;
        finish(&state, saved).await
    })
}

#[cfg(test)]
#[path = "settings_voice.test.rs"]
mod tests;
