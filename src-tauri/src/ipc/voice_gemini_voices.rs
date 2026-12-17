// IPC handlers for the custom Gemini voices: the prebuilt catalog, adding, removing and checking
// stored voice IDs, and choosing the Replies voice. No answer, error or log here ever holds the
// key, and nothing is stored unless every validation step passed.
use std::sync::Arc;

use serde_json::{json, Value};

use crate::store::settings::voice::{validate_display_name, CustomVoice, CustomVoiceStatus};
use crate::voice::gemini::errors::{detail_fields, detailed_message};
use crate::voice::gemini::key_store::KeyStore;
use crate::voice::gemini::voice_id::CustomVoiceId;
use crate::voice::gemini::voices::{GeminiVoices, VoiceLookup, VoiceLookupError, VoicesTransport};
use crate::voice::gemini::voices_http::ReqwestVoicesTransport;
use crate::voice::gemini::GeminiError;

use super::settings_voice::finish;
use super::voice_gemini::{field, gemini_error, stored_key};
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

const NO_SUCH_VOICE: &str = "Google has no voice with this ID.";

pub fn register(d: &mut Dispatcher) {
    d.register("voice.gemini.listVoices", voice_gemini_list_voices);
    d.register("voice.gemini.addCustomVoice", voice_gemini_add_custom_voice);
    d.register(
        "voice.gemini.removeCustomVoice",
        voice_gemini_remove_custom_voice,
    );
    d.register(
        "voice.gemini.checkCustomVoices",
        voice_gemini_check_custom_voices,
    );
    d.register(
        "settings.setVoiceRepliesGeminiVoice",
        settings_set_voice_replies_gemini_voice,
    );
}

/// A string field of the request, or `invalid-argument` naming it.
fn string_field<'a>(channel: &str, args: &'a [Value], name: &str) -> Result<&'a str, IpcError> {
    field(channel, args, name)?
        .as_str()
        .ok_or_else(|| invalid_argument(format!("{channel}: {name} must be a string")))
}

fn lookup_error(err: VoiceLookupError) -> IpcError {
    match err {
        VoiceLookupError::BadId(why) => invalid_argument(why.message()),
        VoiceLookupError::Failed { error, detail } => {
            log::warn!(
                "gemini voice lookup failed: code={} status={:?} reason={}",
                error.code(),
                detail.status,
                detail.reason.as_deref().unwrap_or("none")
            );
            IpcError::new(error.code(), detailed_message(&error, "", &detail))
                .with_detail(detail_fields("", &detail))
        }
    }
}

/// A store refusal (a rule the caller broke) is `invalid-argument`; any other failure is a write
/// failure, exactly as for the other setting commands.
async fn finish_store(
    state: &AppState,
    saved: std::io::Result<crate::store::settings::Settings>,
) -> Result<Value, IpcError> {
    match saved {
        Err(err) if err.kind() == std::io::ErrorKind::InvalidInput => {
            Err(invalid_argument(err.to_string()))
        }
        other => finish(state, other).await,
    }
}

/// The prebuilt catalog in API order. `make_transport` runs only once a key is stored, so no
/// client or network object exists for a key-less request.
pub async fn list_voices_with<T: VoicesTransport>(
    store: &Arc<dyn KeyStore>,
    make_transport: impl FnOnce() -> Result<T, GeminiError>,
) -> Result<Value, GeminiError> {
    let key = stored_key(store).await?.ok_or(GeminiError::MissingKey)?;
    let voices = GeminiVoices::new(key, make_transport()?)
        .list_prebuilt()
        .await?;
    let voices: Vec<Value> = voices
        .into_iter()
        .map(|voice| {
            json!({
                "id": voice.id,
                "displayName": voice.display_name,
                "descriptor": voice.descriptor,
            })
        })
        .collect();
    Ok(json!({ "voices": voices }))
}

/// Validates, optionally asks Google, then stores one custom voice; with no key the voice is
/// stored `notChecked` and `make_transport` never runs.
pub async fn add_custom_voice_with<T: VoicesTransport>(
    state: &AppState,
    raw_id: &str,
    raw_name: &str,
    make_transport: impl FnOnce() -> Result<T, GeminiError>,
) -> Result<Value, IpcError> {
    let id = CustomVoiceId::parse(raw_id).map_err(|why| invalid_argument(why.message()))?;
    let display_name = validate_display_name(raw_name).map_err(invalid_argument)?;
    state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .check_new_custom_voice(id.as_str())
        .map_err(invalid_argument)?;

    let status = match stored_key(&state.key_store).await.map_err(gemini_error)? {
        None => CustomVoiceStatus::NotChecked,
        Some(key) => {
            let client = GeminiVoices::new(key, make_transport().map_err(gemini_error)?);
            match client.get_voice(id.as_str()).await.map_err(lookup_error)? {
                VoiceLookup::Found(_) => CustomVoiceStatus::Checked,
                VoiceLookup::Unknown => return Err(invalid_argument(NO_SUCH_VOICE)),
            }
        }
    };

    let voice = CustomVoice {
        id: id.as_str().to_owned(),
        display_name,
        status,
    };
    let saved = state.settings.lock().await.add_custom_voice(voice).await;
    finish_store(state, saved).await
}

/// Re-checks every `notChecked` voice: found is `checked`, not found is `unavailable`. A typed
/// failure leaves every status as it was.
pub async fn check_custom_voices_with<T: VoicesTransport>(
    state: &AppState,
    make_transport: impl FnOnce() -> Result<T, GeminiError>,
) -> Result<Value, IpcError> {
    let key = stored_key(&state.key_store)
        .await
        .map_err(gemini_error)?
        .ok_or_else(|| gemini_error(GeminiError::MissingKey))?;
    let pending: Vec<String> = state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .custom_voices
        .iter()
        .filter(|voice| voice.status == CustomVoiceStatus::NotChecked)
        .map(|voice| voice.id.clone())
        .collect();
    if pending.is_empty() {
        let current = state.settings.lock().await.get().clone();
        return Ok(serde_json::to_value(current).expect("Settings is always JSON-serialisable"));
    }

    let client = GeminiVoices::new(key, make_transport().map_err(gemini_error)?);
    let mut updates = Vec::with_capacity(pending.len());
    for id in pending {
        let status = match client.get_voice(&id).await.map_err(lookup_error)? {
            VoiceLookup::Found(_) => CustomVoiceStatus::Checked,
            VoiceLookup::Unknown => CustomVoiceStatus::Unavailable,
        };
        updates.push((id, status));
    }
    let saved = state
        .settings
        .lock()
        .await
        .set_custom_voice_statuses(&updates)
        .await;
    finish(state, saved).await
}

/// `voice.gemini.listVoices`.
pub fn voice_gemini_list_voices(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        list_voices_with(&state.key_store, ReqwestVoicesTransport::new)
            .await
            .map_err(gemini_error)
    })
}

/// `voice.gemini.addCustomVoice`.
pub fn voice_gemini_add_custom_voice(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "voice.gemini.addCustomVoice";
        let id = string_field(CHANNEL, &args, "id")?;
        let name = string_field(CHANNEL, &args, "displayName")?;
        add_custom_voice_with(&state, id, name, ReqwestVoicesTransport::new).await
    })
}

/// `voice.gemini.removeCustomVoice`: removing an absent ID is not an error.
pub fn voice_gemini_remove_custom_voice(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let id = string_field("voice.gemini.removeCustomVoice", &args, "id")?;
        let saved = state.settings.lock().await.remove_custom_voice(id).await;
        finish(&state, saved).await
    })
}

/// `voice.gemini.checkCustomVoices`.
pub fn voice_gemini_check_custom_voices(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { check_custom_voices_with(&state, ReqwestVoicesTransport::new).await })
}

/// `settings.setVoiceRepliesGeminiVoice`: `null` is the default voice; any other value must be a
/// prebuilt voice name or the ID of a stored custom voice.
pub fn settings_set_voice_replies_gemini_voice(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "settings.setVoiceRepliesGeminiVoice";
        let voice = match field(CHANNEL, &args, "voiceId")? {
            Value::Null => None,
            Value::String(id) => Some(id.clone()),
            _ => {
                return Err(invalid_argument(format!(
                    "{CHANNEL} expects {{ voiceId: string | null }}"
                )))
            }
        };
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_replies_gemini_voice(voice)
            .await;
        finish_store(&state, saved).await
    })
}

#[cfg(test)]
#[path = "voice_gemini_voices.test.rs"]
mod tests;
