// IPC handlers for the Gemini voice settings: `settings.setVoiceProvider`, `settings.setVoiceModel`,
// `settings.setVoiceThinkingLevel` and `settings.setVoicePersona` (#2931). Each takes one object
// argument and returns the full Settings, like the other voice setters.
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::store::settings::voice::{validate_model, validate_persona};
use crate::voice::gemini::{GeminiError, ThinkingLevel, VoiceMode, VoiceProvider};

use super::settings_voice::finish;
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setVoiceProvider", set_voice_provider);
    d.register("settings.setVoiceModel", set_voice_model);
    d.register("settings.setVoiceThinkingLevel", set_voice_thinking_level);
    d.register("settings.setVoicePersona", set_voice_persona);
}

fn gemini_error(err: GeminiError) -> IpcError {
    IpcError::new(err.code(), err.to_string())
}

fn field<'a>(channel: &str, args: &'a [Value], name: &str) -> Result<&'a Value, IpcError> {
    args.first()
        .and_then(|payload| payload.get(name))
        .ok_or_else(|| invalid_argument(format!("{channel} expects a {name} field")))
}

/// A wire enum value, or `invalid-argument` naming the field.
fn parse_wire<T: DeserializeOwned>(
    channel: &str,
    args: &[Value],
    name: &str,
) -> Result<T, IpcError> {
    serde_json::from_value(field(channel, args, name)?.clone())
        .map_err(|_| invalid_argument(format!("{channel}: {name} is not a recognised value")))
}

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

/// Reads the key store off the async runtime; the key itself is dropped at once.
async fn key_is_stored(state: &AppState) -> Result<bool, IpcError> {
    let store = state.key_store.clone();
    tokio::task::spawn_blocking(move || store.get().map(|key| key.is_some()))
        .await
        .map_err(|_| gemini_error(GeminiError::KeyStore))?
        .map_err(|_| gemini_error(GeminiError::KeyStore))
}

pub fn set_voice_provider(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoiceProvider";
        let mode: VoiceMode = parse_wire(CHANNEL, &args, "mode")?;
        let provider: Option<VoiceProvider> = parse_optional_wire(CHANNEL, &args, "provider")?;
        if provider == Some(VoiceProvider::Gemini) && !key_is_stored(&state).await? {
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

#[cfg(test)]
#[path = "settings_voice_gemini.test.rs"]
mod tests;
