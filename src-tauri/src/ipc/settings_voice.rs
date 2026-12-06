// IPC handlers for `settings.setVoiceInputEnabled`, `settings.setVoicePushToTalkKey`,
// `settings.setVoiceSendOnRelease` (#2500) and `settings.setVoiceRepliesEnabled` (#2502). Own file
// for the 600-line cap of `settings.rs`.
// Each takes one object argument, as the renderer bridge sends it.
use std::path::Path;

use serde_json::Value;

use crate::store::settings::voice::validate_chord;
use crate::voice::manifest::{self, Manifest};
use crate::voice::manifest_tts::TtsManifest;
use crate::voice::{model_dir, model_files_present, reference_clip_path, tts_model_dir};

use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setVoiceInputEnabled", set_voice_input_enabled);
    d.register("settings.setVoicePushToTalkKey", set_voice_push_to_talk_key);
    d.register("settings.setVoiceSendOnRelease", set_voice_send_on_release);
    d.register("settings.setVoiceRepliesEnabled", set_voice_replies_enabled);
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

pub(super) async fn finish(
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

/// Spoken replies need the verified text-to-speech files and a reply-voice clip, in that order of
/// complaint, so the settings screen can point at whichever is missing.
async fn enable_replies(state: &AppState, tts: &TtsManifest) -> Result<(), IpcError> {
    if !model_files_present(&tts_model_dir(&state.data_dir), &tts.files_manifest()) {
        return Err(IpcError::new(
            "tts_model_missing",
            "Download the spoken-replies voice model before turning spoken replies on",
        ));
    }
    let named = state.settings.lock().await.get().voice.reply_clip.is_some();
    if named && reference_clip_path(&state.data_dir).is_file() {
        Ok(())
    } else {
        Err(IpcError::new(
            "clip_missing",
            "Choose a voice clip before turning spoken replies on",
        ))
    }
}

async fn set_replies(
    state: AppState,
    args: Vec<Value>,
    tts: &TtsManifest,
) -> Result<Value, IpcError> {
    let enabled = bool_field("settings.setVoiceRepliesEnabled", &args, "enabled")?;
    if enabled {
        enable_replies(&state, tts).await?;
    }
    let saved = state
        .settings
        .lock()
        .await
        .set_voice_replies_enabled(enabled)
        .await;
    finish(&state, saved).await
}

pub fn set_voice_replies_enabled(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { set_replies(state, args, TtsManifest::pinned()).await })
}

#[cfg(test)]
#[path = "settings_voice.test.rs"]
mod tests;
