// Routes dictation to Gemini when Dictation resolves to it. The clip is transcribed after the
// recording stops; the key lives only in the transcribe closure and never reaches an error or event.
use std::sync::Arc;

use serde_json::Value;

use crate::voice::cloud_dictation::CloudTranscribe;
use crate::voice::gemini::audio::encode_wav;
use crate::voice::gemini::errors::FailedCall;
use crate::voice::gemini::models::{is_valid_model_id, DEFAULT_DICTATION_MODEL};
use crate::voice::gemini::resolve::{resolve_provider, voice_readiness, Readiness};
use crate::voice::gemini::transcribe::{GeminiTranscriber, TranscribeTransport};
use crate::voice::gemini::transcribe_http::ReqwestTranscribeTransport;
use crate::voice::gemini::{ApiKey, GeminiError, VoiceMode, VoiceProvider};
use crate::voice::sidecar::{ClipRecording, CloudAudioError};

use super::voice::ipc_error;
use super::voice_gemini::{gemini_error, stored_key};
use super::{invalid_argument, AppState, IpcError};

/// The sidecar captures 16 kHz mono PCM16, which is what the clip's bytes are.
const CAPTURE_SAMPLE_RATE: u32 = 16_000;

/// Where one dictation is transcribed.
pub(super) enum Route {
    Local,
    Gemini { key: ApiKey, model: String },
}

/// `localOnce` from a `method` request payload; absent or null is false, anything else but a
/// boolean is refused.
pub(super) fn local_once_flag(args: &[Value], method: &str) -> Result<bool, IpcError> {
    match args.first().and_then(|payload| payload.get("localOnce")) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(flag)) => Ok(*flag),
        Some(_) => Err(invalid_argument(format!(
            "{method} expects localOnce to be a boolean"
        ))),
    }
}

/// `localOnce` from a `voice.startRecording` payload.
pub(super) fn local_once_arg(args: &[Value]) -> Result<bool, IpcError> {
    local_once_flag(args, "voice.startRecording")
}

/// Which side handles a voice mode once the saved choice, `localOnce` and the stored key agree.
pub(super) enum Resolved {
    Local,
    Gemini(ApiKey),
}

/// Resolves the provider for `mode`; the key store is read only when the choice needs it.
pub(super) async fn resolve_route(
    state: &AppState,
    mode: VoiceMode,
    local_once: bool,
) -> Result<Resolved, GeminiError> {
    let saved = state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .provider(mode);
    if local_once || saved == Some(VoiceProvider::Local) {
        return Ok(Resolved::Local);
    }
    let key = match stored_key(&state.key_store).await {
        Ok(key) => key,
        // Nothing chose Gemini, so a broken Credential Manager must not silence the local path.
        Err(_) if saved.is_none() => return Ok(Resolved::Local),
        Err(err) => return Err(err),
    };
    match resolve_provider(saved, key.is_some(), local_once)? {
        VoiceProvider::Local => Ok(Resolved::Local),
        VoiceProvider::Gemini => key.map(Resolved::Gemini).ok_or(GeminiError::MissingKey),
    }
}

/// Whether a key is stored for a mode whose saved choice is `saved`. A local choice never reads
/// the store; an unchosen one treats an unreadable store as no key so local stays reachable.
async fn key_is_set(state: &AppState, saved: Option<VoiceProvider>) -> Result<bool, GeminiError> {
    if saved == Some(VoiceProvider::Local) {
        return Ok(false);
    }
    match stored_key(&state.key_store).await {
        Ok(key) => Ok(key.is_some()),
        Err(_) if saved.is_none() => Ok(false),
        Err(err) => Err(err),
    }
}

/// Whether `mode` can run on its resolved provider; `local_model_ready` is the local provider's
/// verified model for that mode.
pub(super) async fn mode_readiness(
    state: &AppState,
    mode: VoiceMode,
    local_model_ready: bool,
) -> Result<Readiness, GeminiError> {
    let saved = state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .provider(mode);
    let key_set = key_is_set(state, saved).await?;
    Ok(voice_readiness(saved, key_set, local_model_ready))
}

/// Resolves the Dictation provider and, for Gemini, the transcription model.
pub(super) async fn dictation_route(
    state: &AppState,
    local_once: bool,
) -> Result<Route, GeminiError> {
    let Resolved::Gemini(key) = resolve_route(state, VoiceMode::Dictation, local_once).await?
    else {
        return Ok(Route::Local);
    };
    let model = state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .dictation_model
        .clone()
        .unwrap_or_else(|| DEFAULT_DICTATION_MODEL.to_owned());
    Ok(Route::Gemini { key, model })
}

/// A closure that wraps each clip as a WAV and returns the transcript from `model`, or the failed
/// call with the model and clip seconds it spent.
pub(super) fn transcribe_closure<T>(key: ApiKey, model: String, transport: T) -> CloudTranscribe
where
    T: TranscribeTransport + Send + Sync + 'static,
{
    let transcriber = Arc::new(GeminiTranscriber::new(key, transport));
    Arc::new(move |clip: ClipRecording| {
        let transcriber = Arc::clone(&transcriber);
        let model = model.clone();
        Box::pin(async move {
            // The model becomes part of the request path, so a malformed one is never sent.
            if !is_valid_model_id(&model) {
                return Err(FailedCall::unsent(GeminiError::ClientSetup, &model));
            }
            let wav = encode_wav(CAPTURE_SAMPLE_RATE, &clip.pcm);
            transcriber.transcribe(&model, &wav).await
        })
    })
}

/// A failed cloud start as the renderer sees it: a typed Gemini error, or the ordinary voice one.
pub(super) fn cloud_start_error(err: CloudAudioError) -> IpcError {
    match err.gemini() {
        Some(gemini) => gemini_error(gemini),
        None => match err {
            CloudAudioError::Voice(voice) => ipc_error(voice.into()),
            CloudAudioError::Outdated => gemini_error(GeminiError::SidecarOutdated),
        },
    }
}

/// Starts a Gemini-transcribed recording when Dictation resolves to Gemini. `Ok(false)` leaves the
/// request to the local path; no key is read when the input is off, or the choice is local.
pub(super) async fn start_if_gemini(
    state: &AppState,
    session_id: &str,
    enabled: bool,
    local_once: bool,
) -> Result<bool, IpcError> {
    if !enabled {
        return Ok(false);
    }
    let Route::Gemini { key, model } = dictation_route(state, local_once)
        .await
        .map_err(gemini_error)?
    else {
        return Ok(false);
    };
    let transport = ReqwestTranscribeTransport::new().map_err(gemini_error)?;
    state
        .voice
        .start_recording_cloud(
            session_id.to_owned(),
            transcribe_closure(key, model.clone(), transport),
            model,
        )
        .await
        .map_err(cloud_start_error)?;
    Ok(true)
}

#[cfg(test)]
#[path = "voice_gemini_dictation.test.rs"]
mod tests;
