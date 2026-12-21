// Routes spoken replies to Gemini when Replies resolves to it, and the voice audition button. A
// failed sentence reaches the renderer as a `voice-gemini-error` event; no key is ever in one.
use serde_json::{json, Value};

use crate::events::{emit, VOICE_GEMINI_ERROR};
use crate::voice::cloud_speak::{
    fallback_log_line, gemini_error_payload, resolve_speak_voice, ClipPlayer, CloudSpeakError,
    CloudSpeaker, SentenceRequest, SpeechTarget, Synthesizer,
};
use crate::voice::gemini::client::GeminiClient;
use crate::voice::gemini::models::DEFAULT_REPLIES_MODEL;
use crate::voice::gemini::{ApiKey, GeminiError, VoiceMode};

use super::voice_gemini::{gemini_error, stored_key};
use super::voice_gemini_dictation::{local_once_flag, resolve_route, Resolved};
use super::{AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("voice.gemini.audition", voice_gemini_audition);
}

/// Where one reply sentence is spoken.
pub(super) enum Route {
    Local,
    Gemini { key: ApiKey, target: SpeechTarget },
}

/// `localOnce` from a `voice.speak` payload.
pub(super) fn local_once_arg(args: &[Value]) -> Result<bool, IpcError> {
    local_once_flag(args, "voice.speak")
}

/// The model and the one main voice, resolved for this call: an unusable saved voice is spoken as
/// Orus here and the saved setting stays as it is.
async fn replies_target(state: &AppState) -> SpeechTarget {
    let catalog = state.voice.gemini_catalog();
    let guard = state.settings.lock().await;
    let gemini = &guard.get().voice.gemini;
    let saved: Vec<&str> = gemini.custom_voices.iter().map(|v| v.id.as_str()).collect();
    let (voice, fallback) = resolve_speak_voice(&gemini.live_voice, &saved, catalog.as_deref());
    if let Some(why) = fallback {
        log::warn!("{}", fallback_log_line(why));
    }
    SpeechTarget {
        model: gemini
            .replies_model
            .clone()
            .unwrap_or_else(|| DEFAULT_REPLIES_MODEL.to_owned()),
        voice: Some(voice.to_owned()),
    }
}

/// Resolves the Replies provider and, for Gemini, the model and voice.
pub(super) async fn replies_route(
    state: &AppState,
    local_once: bool,
) -> Result<Route, GeminiError> {
    let Resolved::Gemini(key) = resolve_route(state, VoiceMode::Replies, local_once).await? else {
        return Ok(Route::Local);
    };
    Ok(Route::Gemini {
        key,
        target: replies_target(state).await,
    })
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

/// Reports a reply that could not start once: the first sentence stops the reply, so the ones after
/// it find it stopped and stay silent.
fn report_start_failure(
    speaker: &CloudSpeaker,
    request: &SentenceRequest,
    error: GeminiError,
    emit: impl Fn(Value),
) {
    if speaker.stop_reply(&request.reply_id) {
        emit(gemini_error_payload(
            &CloudSpeakError::from(error),
            &request.reply_id,
            &request.text,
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
    let speaker = state.voice.cloud_speaker();
    let route = match replies_route(state, local_once).await {
        Ok(Route::Local) => return false,
        Ok(Route::Gemini { key, target }) => speaker
            .transport()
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
        Err(err) => {
            report_start_failure(speaker, &request, err, |payload| emit_error(state, payload))
        }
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
    let target = replies_target(state).await;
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
        let busy = state
            .voice
            .cloud_speaker()
            .begin_audition()
            .ok_or_else(|| IpcError::new("audition-busy", "An audition is already playing."))?;
        let (key, target, session_id) = audition_inputs(&state).await?;
        let client = GeminiClient::new(
            key,
            state
                .voice
                .cloud_speaker()
                .transport()
                .map_err(gemini_error)?,
        );
        let reply_id = CloudSpeaker::fresh_audition_id();
        let spawned_id = reply_id.clone();
        tokio::spawn(async move {
            let _busy = busy;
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
