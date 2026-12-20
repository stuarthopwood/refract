// IPC handlers for `settings.setVoiceInputEnabled`, `settings.setVoicePushToTalkKey`,
// `settings.setVoiceSendOnRelease` (#2500), `settings.setVoiceRecordingStyle` (#3023) and
// `settings.setVoiceRepliesEnabled` (#2502). Own file for the 600-line cap of `settings.rs`.
// Each takes one object argument, as the renderer bridge sends it.

use serde_json::Value;

use crate::store::settings::voice::{validate_chord, RecordingStyle};
use crate::voice::manifest::Manifest;
use crate::voice::manifest_tts::TtsManifest;
use crate::voice::{model_dir, model_files_present, tts_model_dir};

use crate::voice::gemini::resolve::Readiness;
use crate::voice::gemini::{GeminiError, VoiceMode};

use super::voice_gemini::gemini_error;
use super::voice_gemini_dictation::mode_readiness;
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setVoiceInputEnabled", set_voice_input_enabled);
    d.register("settings.setVoicePushToTalkKey", set_voice_push_to_talk_key);
    d.register("settings.setVoiceSendOnRelease", set_voice_send_on_release);
    d.register("settings.setVoiceRecordingStyle", set_voice_recording_style);
    d.register("settings.setVoiceRepliesEnabled", set_voice_replies_enabled);
}

fn bool_field(channel: &str, args: &[Value], field: &str) -> Result<bool, IpcError> {
    args.first()
        .and_then(|payload| payload.get(field))
        .and_then(Value::as_bool)
        .ok_or_else(|| invalid_argument(format!("{channel} expects {{ {field}: boolean }}")))
}

/// Turning a mode on needs its resolved provider to be able to run: Gemini with a saved key needs
/// no local model, the local provider needs its verified one.
async fn require_ready(
    state: &AppState,
    mode: VoiceMode,
    local_model_ready: bool,
    missing: (&'static str, &'static str),
) -> Result<(), IpcError> {
    match mode_readiness(state, mode, local_model_ready)
        .await
        .map_err(gemini_error)?
    {
        Readiness::Ready => Ok(()),
        Readiness::LocalModelMissing => Err(IpcError::new(missing.0, missing.1)),
        Readiness::GeminiKeyMissing => Err(gemini_error(GeminiError::MissingKey)),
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

/// Turns dictation on or off; turning it on needs the resolved provider to be ready.
async fn set_input(
    state: AppState,
    args: Vec<Value>,
    manifest: &Manifest,
) -> Result<Value, IpcError> {
    let enabled = bool_field("settings.setVoiceInputEnabled", &args, "enabled")?;
    if enabled {
        require_ready(
            &state,
            VoiceMode::Dictation,
            // A full-size file under its final name is a verified one: the downloader only
            // renames a file into place after it verified.
            model_files_present(&model_dir(&state.data_dir), manifest),
            (
                "model_missing",
                "Download the speech model before turning voice input on",
            ),
        )
        .await?;
    }
    let saved = state
        .settings
        .lock()
        .await
        .set_voice_input_enabled(enabled)
        .await;
    finish(&state, saved).await
}

pub fn set_voice_input_enabled(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { set_input(state, args, Manifest::pinned()).await })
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

pub fn set_voice_recording_style(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let style = args
            .first()
            .and_then(|payload| payload.get("style"))
            .and_then(Value::as_str)
            .and_then(RecordingStyle::from_name)
            .ok_or_else(|| {
                invalid_argument(
                    "settings.setVoiceRecordingStyle expects { style: \"click\" | \"hold\" }",
                )
            })?;
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_recording_style(style)
            .await;
        finish(&state, saved).await
    })
}

/// Spoken replies on the local provider need only the verified text-to-speech files: they include
/// the default voice, so a user clip is optional. Gemini with a key needs none.
async fn enable_replies(state: &AppState, tts: &TtsManifest) -> Result<(), IpcError> {
    require_ready(
        state,
        VoiceMode::Replies,
        model_files_present(&tts_model_dir(&state.data_dir), &tts.files_manifest()),
        (
            "tts_model_missing",
            "Download the spoken-replies voice model before turning spoken replies on",
        ),
    )
    .await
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
