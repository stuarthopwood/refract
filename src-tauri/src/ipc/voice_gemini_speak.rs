// Routes spoken replies to Gemini when Replies resolves to it, and the voice audition button. A
// failed sentence reaches the renderer as a `voice-gemini-error` event; no key is ever in one.
use serde_json::{json, Value};

use crate::events::{emit, VOICE_GEMINI_ERROR};
use crate::voice::cloud_speak::{
    gemini_error_payload, ClipPlayer, CloudSpeakError, CloudSpeaker, SentenceRequest,
    SpeechTarget, Synthesizer,
};
use crate::voice::gemini::client::GeminiClient;
use crate::voice::gemini::models::DEFAULT_REPLIES_MODEL;
use crate::voice::gemini::resolve::resolve_provider;
use crate::voice::gemini::speech::ReqwestSpeechTransport;
use crate::voice::gemini::{ApiKey, GeminiError, VoiceMode, VoiceProvider};

use super::voice_gemini::{gemini_error, stored_key};
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("voice.gemini.audition", voice_gemini_audition);
}

/// Where one reply sentence is spoken.
pub(super) enum Route {
    Local,
    Gemini { key: ApiKey, target: SpeechTarget },
}

/// `localOnce` from the request payload; absent or null is false, anything else but a boolean is refused.
pub(super) fn local_once_arg(args: &[Value]) -> Result<bool, IpcError> {
    match args.first().and_then(|payload| payload.get("localOnce")) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(flag)) => Ok(*flag),
        Some(_) => Err(invalid_argument("voice.speak expects localOnce to be a boolean")),
    }
}

async fn replies_settings(state: &AppState) -> (Option<VoiceProvider>, SpeechTarget) {
    let guard = state.settings.lock().await;
    let gemini = &guard.get().voice.gemini;
    let target = SpeechTarget {
        model: gemini
            .replies_model
            .clone()
            .unwrap_or_else(|| DEFAULT_REPLIES_MODEL.to_owned()),
        voice: gemini.replies_voice.clone(),
    };
    (gemini.provider(VoiceMode::Replies), target)
}

/// Resolves the Replies provider; the key store is read only when the choice needs it.
pub(super) async fn replies_route(state: &AppState, local_once: bool) -> Result<Route, GeminiError> {
    let (saved, target) = replies_settings(state).await;
    if local_once || saved == Some(VoiceProvider::Local) {
        return Ok(Route::Local);
    }
    let key = match stored_key(&state.key_store).await {
        Ok(key) => key,
        // Nothing chose Gemini, so a broken Credential Manager must not silence local replies.
        Err(_) if saved.is_none() => return Ok(Route::Local),
        Err(err) => return Err(err),
    };
    match resolve_provider(saved, key.is_some(), local_once)? {
        VoiceProvider::Local => Ok(Route::Local),
        VoiceProvider::Gemini => key
            .map(|key| Route::Gemini { key, target })
            .ok_or(GeminiError::MissingKey),
    }
}

fn emit_error(state: &AppState, payload: Value) {
    let app = state
        .app_handle
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone();
    if let Some(app) = app {
        emit(&app, VOICE_GEMINI_ERROR, payload);
    }
}

/// Speaks one sentence and reports a failure through `emit`.
pub(super) async fn run_sentence<Y: Synthesizer, P: ClipPlayer>(
    speaker: &CloudSpeaker,
    synth: &Y,
    player: &P,
    target: &SpeechTarget,
    request: &SentenceRequest,
    emit: impl Fn(Value),
) {
    if let Err(err) = speaker
        .speak_sentence_cloud(synth, player, target, request)
        .await
    {
        emit(gemini_error_payload(&err, &request.reply_id, &request.text));
    }
}

/// Speaks the audition sample as `reply_id` and reports a failure through `emit`.
pub(super) async fn run_audition<Y: Synthesizer, P: ClipPlayer>(
    speaker: &CloudSpeaker,
    synth: &Y,
    player: &P,
    target: &SpeechTarget,
    session_id: &str,
    reply_id: &str,
    emit: impl Fn(Value),
) {
    if let Err(err) = speaker
        .audition(synth, player, target, session_id, reply_id)
        .await
    {
        emit(gemini_error_payload(
            &err,
            reply_id,
            crate::voice::cloud_speak::AUDITION_SAMPLE,
        ));
    }
}

/// Speaks `request` through Gemini when Replies resolves to it; `false` means "speak locally".
/// Failures to start (no key, no HTTP client) are events, not errors, like later ones.
pub(super) async fn speak_if_gemini(
    state: &AppState,
    local_once: bool,
    request: SentenceRequest,
) -> bool {
    let route = match replies_route(state, local_once).await {
        Ok(Route::Local) => return false,
        Ok(Route::Gemini { key, target }) => ReqwestSpeechTransport::new()
            .map(|transport| (GeminiClient::new(key, transport), target)),
        Err(err) => Err(err),
    };
    match route {
        Ok((client, target)) => {
            let state = state.clone();
            tokio::spawn(async move {
                let voice = &state.voice;
                run_sentence(
                    voice.cloud_speaker(),
                    &client,
                    voice.reply_player(),
                    &target,
                    &request,
                    |payload| emit_error(&state, payload),
                )
                .await;
            });
        }
        Err(err) => emit_error(
            state,
            gemini_error_payload(&CloudSpeakError::from(err), &request.reply_id, &request.text),
        ),
    }
    true
}

/// The inputs an audition needs, or why it cannot run.
pub(super) async fn audition_inputs(
    state: &AppState,
) -> Result<(ApiKey, SpeechTarget, String), IpcError> {
    let key = stored_key(&state.key_store)
        .await
        .map_err(gemini_error)?
        .ok_or_else(|| gemini_error(GeminiError::MissingKey))?;
    let (_, target) = replies_settings(state).await;
    let session_id = state
        .registry
        .lock()
        .await
        .personal_session()
        .map(|session| session.id.clone())
        .ok_or_else(|| {
            IpcError::new(
                "not-personal-agent",
                "Open the personal agent to hear this voice.",
            )
        })?;
    Ok((key, target, session_id))
}

fn voice_gemini_audition(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (key, target, session_id) = audition_inputs(&state).await?;
        let transport = ReqwestSpeechTransport::new().map_err(gemini_error)?;
        let client = GeminiClient::new(key, transport);
        let reply_id = CloudSpeaker::fresh_audition_id();
        let spawned_id = reply_id.clone();
        tokio::spawn(async move {
            let voice = &state.voice;
            run_audition(
                voice.cloud_speaker(),
                &client,
                voice.reply_player(),
                &target,
                &session_id,
                &spawned_id,
                |payload| emit_error(&state, payload),
            )
            .await;
        });
        Ok(json!({ "replyId": reply_id }))
    })
}

#[cfg(test)]
#[path = "voice_gemini_speak.test.rs"]
mod tests;
