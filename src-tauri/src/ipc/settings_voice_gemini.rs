// IPC handlers for the Gemini voice settings: `settings.setVoiceProvider`, `settings.setVoiceModel`,
// `settings.setVoiceThinkingLevel`, `settings.setVoicePersona`, `settings.setVoiceLiveVoice` and
// `settings.setVoiceLiveFallbackVoice`.
// Each takes one object argument and returns the full Settings, like the other voice setters.
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::store::settings::voice::{
    validate_live_voice, validate_model, validate_persona, VoiceGeminiSettings,
};
use crate::voice::gemini::voice_id::is_custom_id;
use crate::voice::gemini::{GeminiError, ThinkingLevel, VoiceMode, VoiceProvider};

use super::settings_voice::finish;
use super::voice_gemini::{field, gemini_error, parse_wire, stored_key};
use super::voice_gemini_voices::finish_store;
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setVoiceProvider", set_voice_provider);
    d.register("settings.setVoiceModel", set_voice_model);
    d.register("settings.setVoiceThinkingLevel", set_voice_thinking_level);
    d.register("settings.setVoicePersona", set_voice_persona);
    d.register("settings.setVoiceLiveVoice", set_voice_live_voice);
    d.register(
        "settings.setVoiceLiveFallbackVoice",
        set_voice_live_fallback_voice,
    );
}

const FALLBACK_REJECTED: &str =
    "A fallback voice must be a prebuilt voice, not a custom voice or a voice key.";

/// `null` clears; any other value must deserialise to `T`.
fn parse_optional_wire<T: DeserializeOwned>(
    channel: &str,
    args: &[Value],
    name: &str,
) -> Result<Option<T>, IpcError> {
    match field(channel, args, name)? {
        Value::Null => Ok(None),
        other => serde_json::from_value(other.clone())
            .map(Some)
            .map_err(|_| invalid_argument(format!("{channel}: {name} is not a recognised value"))),
    }
}

pub fn set_voice_provider(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoiceProvider";
        let mode: VoiceMode = parse_wire(CHANNEL, &args, "mode")?;
        let provider: Option<VoiceProvider> = parse_optional_wire(CHANNEL, &args, "provider")?;
        if provider == Some(VoiceProvider::Gemini)
            && stored_key(&state.key_store)
                .await
                .map_err(gemini_error)?
                .is_none()
        {
            return Err(gemini_error(GeminiError::MissingKey));
        }
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_provider(mode, provider)
            .await;
        finish(&state, saved).await
    })
}

pub fn set_voice_model(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoiceModel";
        let mode: VoiceMode = parse_wire(CHANNEL, &args, "mode")?;
        let model = match field(CHANNEL, &args, "model")? {
            Value::Null => None,
            Value::String(id) => {
                validate_model(id).map_err(|why| invalid_argument(format!("{CHANNEL}: {why}")))?;
                Some(id.clone())
            }
            _ => {
                return Err(invalid_argument(format!(
                    "{CHANNEL} expects {{ model: string | null }}"
                )))
            }
        };
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_model(mode, model)
            .await;
        finish(&state, saved).await
    })
}

pub fn set_voice_thinking_level(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let level: ThinkingLevel = parse_wire("settings.setVoiceThinkingLevel", &args, "level")?;
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_thinking_level(level)
            .await;
        finish(&state, saved).await
    })
}

pub fn set_voice_persona(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoicePersona";
        let persona = field(CHANNEL, &args, "persona")?
            .as_str()
            .ok_or_else(|| invalid_argument(format!("{CHANNEL} expects {{ persona: string }}")))?;
        let persona = validate_persona(persona)
            .map_err(|why| invalid_argument(format!("{CHANNEL}: {why}")))?;
        let saved = state.settings.lock().await.set_voice_persona(persona).await;
        finish(&state, saved).await
    })
}

/// `settings.setVoiceLiveVoice`: the one voice for every Gemini mode. The store refuses anything
/// that is neither a prebuilt-shaped name nor a stored custom id, and the refusal names no value.
pub fn set_voice_live_voice(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoiceLiveVoice";
        let voice = voice_field(CHANNEL, &args)?;
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_live_voice(voice.to_owned())
            .await;
        finish_store(&state, saved).await
    })
}

/// `settings.setVoiceLiveFallbackVoice`: a prebuilt name from the last fetched list. With no list
/// loaded only the default is accepted, so a fresh install can still pick it.
pub fn set_voice_live_fallback_voice(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoiceLiveFallbackVoice";
        let voice = voice_field(CHANNEL, &args)?;
        if is_custom_id(voice) {
            log::warn!(
                "voice settings: the fallback voice was refused: a custom voice or voice key"
            );
            return Err(IpcError::new("gemini_voice_rejected", FALLBACK_REJECTED));
        }
        validate_live_voice(voice).map_err(|why| invalid_argument(format!("{CHANNEL}: {why}")))?;
        match state.voice.gemini_catalog() {
            None if voice != VoiceGeminiSettings::default().live_fallback_voice => {
                return Err(gemini_error(GeminiError::VoiceListNotLoaded));
            }
            Some(listed) if !listed.iter().any(|name| name == voice) => {
                return Err(invalid_argument(format!(
                    "{CHANNEL}: that voice is not in Google's voice list"
                )));
            }
            _ => {}
        }
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_live_fallback_voice(voice.to_owned())
            .await;
        finish_store(&state, saved).await
    })
}

fn voice_field<'a>(channel: &str, args: &'a [Value]) -> Result<&'a str, IpcError> {
    field(channel, args, "voice")?
        .as_str()
        .ok_or_else(|| invalid_argument(format!("{channel} expects {{ voice: string }}")))
}

#[cfg(test)]
#[path = "settings_voice_gemini.test.rs"]
mod tests;
