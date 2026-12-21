// IPC handlers for the `voice.*` channels (#2500, #2502). Each one unpacks its argument and hands the
// work to `VoiceService`, which owns every piece of state; the settings channels live in
// `settings_voice.rs`.
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex, PoisonError};

use serde_json::Value;

use crate::store::registry::RegistryStore;
use crate::voice::clip;
use crate::voice::cloud_speak::SentenceRequest;
use crate::voice::service::{Parts, ServiceError, VoiceService, VoiceStatus};
use crate::voice::service_tts::TtsParts;
use crate::voice::speak::KindLookup;

use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("voice.getStatus", get_status);
    d.register("voice.download", download);
    d.register("voice.cancelDownload", cancel_download);
    d.register("voice.removeModel", remove_model);
    d.register("voice.startRecording", start_recording);
    d.register("voice.stopRecording", stop_recording);
    d.register("voice.cancelRecording", cancel_recording);
    d.register("voice.speak", speak);
    d.register("voice.stopSpeaking", stop_speaking);
    d.register("voice.pickReplyClip", pick_reply_clip);
    d.register("voice.removeReplyClip", remove_reply_clip);
}

/// The service the app runs with. Events go out through whatever window `app_handle` holds, and
/// are dropped until `setup` has filled it in.
pub fn app_service(
    data_dir: PathBuf,
    app_handle: Arc<StdMutex<Option<tauri::AppHandle>>>,
    registry: Arc<tokio::sync::Mutex<RegistryStore>>,
) -> Arc<VoiceService> {
    VoiceService::new(Parts::production(
        data_dir,
        Arc::new(move |name, payload| {
            let app = app_handle
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone();
            if let Some(app) = app {
                crate::events::emit(&app, name, payload);
            }
        }),
        TtsParts::production(registry_kinds(registry)),
    ))
}

/// Reads a session's kind from the registry, so only the Personal Agent is spoken for.
fn registry_kinds(registry: Arc<tokio::sync::Mutex<RegistryStore>>) -> KindLookup {
    Arc::new(move |id: String| {
        let registry = Arc::clone(&registry);
        Box::pin(async move { registry.lock().await.get_session(&id).map(|s| s.kind) })
    })
}

pub(super) fn ipc_error(err: ServiceError) -> IpcError {
    IpcError::new(err.code, err.message)
}

fn status_value(status: &VoiceStatus) -> Value {
    serde_json::to_value(status).expect("VoiceStatus is always JSON-serialisable")
}

fn tts_value(state: &AppState) -> Value {
    serde_json::to_value(state.voice.status().tts).expect("TtsStatus is always JSON-serialisable")
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Model {
    Stt,
    Tts,
}

/// `{ model?: 'stt' | 'tts' }`; no argument or no `model` means the speech-to-text model, so
/// callers from before spoken replies are unchanged.
fn model_arg(channel: &str, args: &[Value]) -> Result<Model, IpcError> {
    match args.first().and_then(|payload| payload.get("model")) {
        None | Some(Value::Null) => Ok(Model::Stt),
        Some(value) => match value.as_str() {
            Some("stt") => Ok(Model::Stt),
            Some("tts") => Ok(Model::Tts),
            _ => Err(invalid_argument(format!(
                "{channel} expects {{ model?: 'stt' | 'tts' }}"
            ))),
        },
    }
}

/// Spoken replies cannot stay on once their model is gone. Only writes (and announces) the
/// settings when the toggle was on.
async fn turn_replies_off(state: &AppState) -> Result<(), IpcError> {
    let saved = {
        let mut settings = state.settings.lock().await;
        if !settings.get().voice.replies_enabled {
            return Ok(());
        }
        settings.set_voice_replies_enabled(false).await
    };
    super::settings_voice::finish(state, saved).await?;
    Ok(())
}

/// The clip is read from the settings and the disk here, so the status names it after a restart.
pub fn get_status(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let name = state.settings.lock().await.get().voice.reply_clip.clone();
        let shown = clip::info(&state.data_dir, name.as_deref());
        state.voice.show_reply_clip(shown);
        Ok(status_value(&state.voice.status()))
    })
}

pub fn download(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let status = match model_arg("voice.download", &args)? {
            Model::Stt => state.voice.download().await,
            Model::Tts => state.voice.download_tts().await,
        }
        .map_err(ipc_error)?;
        Ok(status_value(&status))
    })
}

pub fn cancel_download(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        match model_arg("voice.cancelDownload", &args)? {
            Model::Stt => state.voice.cancel_download(),
            Model::Tts => state.voice.cancel_tts_download(),
        }
        Ok(Value::Null)
    })
}

pub fn remove_model(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let status = match model_arg("voice.removeModel", &args)? {
            Model::Stt => state.voice.remove_model().await.map_err(ipc_error)?,
            Model::Tts => {
                let status = state.voice.remove_tts_model().await.map_err(ipc_error)?;
                turn_replies_off(&state).await?;
                status
            }
        };
        Ok(status_value(&status))
    })
}

pub fn start_recording(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = args
            .first()
            .and_then(|payload| payload.get("sessionId"))
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .ok_or_else(|| {
                invalid_argument("voice.startRecording expects { sessionId: non-empty string }")
            })?
            .to_owned();
        let local_once = super::voice_gemini_dictation::local_once_arg(&args)?;
        let enabled = state.settings.lock().await.get().voice.input_enabled;
        if super::voice_gemini_dictation::start_if_gemini(&state, &session_id, enabled, local_once)
            .await?
        {
            return Ok(Value::Null);
        }
        state
            .voice
            .start_recording(session_id, enabled)
            .await
            .map_err(ipc_error)?;
        Ok(Value::Null)
    })
}

pub fn stop_recording(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        state.voice.stop_recording().await;
        Ok(Value::Null)
    })
}

pub fn cancel_recording(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        state.voice.cancel_recording().await;
        Ok(Value::Null)
    })
}

/// The longest sentence the renderer sends; it splits longer ones at the last space.
const MAX_SENTENCE_CHARS: usize = 600;

struct Sentence {
    session_id: String,
    reply_id: String,
    index: u32,
    text: String,
}

fn sentence_arg(args: &[Value]) -> Result<Sentence, IpcError> {
    const SHAPE: &str = "voice.speak expects { sessionId: non-empty string, replyId: non-empty \
                         string, index: non-negative integer, text: 1 to 600 characters }";
    let payload = args.first().ok_or_else(|| invalid_argument(SHAPE))?;
    let field = |name: &str| {
        payload
            .get(name)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .ok_or_else(|| invalid_argument(SHAPE))
    };
    let session_id = field("sessionId")?;
    let reply_id = field("replyId")?;
    let text = field("text")?;
    if text.chars().count() > MAX_SENTENCE_CHARS {
        return Err(invalid_argument(SHAPE));
    }
    let index = payload
        .get("index")
        .and_then(Value::as_u64)
        .and_then(|index| u32::try_from(index).ok())
        .ok_or_else(|| invalid_argument(SHAPE))?;
    Ok(Sentence {
        session_id,
        reply_id,
        index,
        text,
    })
}

pub fn speak(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let sentence = sentence_arg(&args)?;
        let local_once = super::voice_gemini_speak::local_once_arg(&args)?;
        let enabled = state.settings.lock().await.get().voice.replies_enabled;
        let request = SentenceRequest {
            session_id: sentence.session_id.clone(),
            reply_id: sentence.reply_id.clone(),
            index: sentence.index,
            text: sentence.text.clone(),
            enabled,
        };
        if super::voice_gemini_speak::speak_if_gemini(&state, local_once, request).await {
            return Ok(Value::Null);
        }
        state
            .voice
            .speak(
                sentence.session_id,
                sentence.reply_id,
                sentence.index,
                sentence.text,
                enabled,
            )
            .await
            .map_err(ipc_error)?;
        Ok(Value::Null)
    })
}

/// `{ replyId?: non-empty string }`; with an id only that reply stops, without one all speech does.
fn reply_id_arg(args: &[Value]) -> Result<Option<String>, IpcError> {
    match args.first().and_then(|payload| payload.get("replyId")) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => match value.as_str().filter(|id| !id.is_empty()) {
            Some(id) => Ok(Some(id.to_owned())),
            None => Err(invalid_argument(
                "voice.stopSpeaking expects { replyId?: non-empty string }",
            )),
        },
    }
}

pub fn stop_speaking(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        match reply_id_arg(&args)? {
            Some(reply_id) => state.voice.stop_reply(&reply_id).await,
            None => state.voice.stop_speaking().await,
        }
        Ok(Value::Null)
    })
}

/// Opens the file dialog, then validates and copies the chosen WAV; `null` when cancelled.
pub fn pick_reply_clip(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let app = state
            .app_handle
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
            .ok_or_else(|| IpcError::new("internal", "the app window is not ready"))?;
        let voice_err = |err| ipc_error(ServiceError::from(err));
        let Some(source) = clip::pick(app).await.map_err(voice_err)? else {
            return Ok(Value::Null);
        };
        let data_dir = state.data_dir.clone();
        let name = tokio::task::spawn_blocking(move || clip::install(&source, &data_dir))
            .await
            .map_err(|err| IpcError::new("internal", err.to_string()))?
            .map_err(voice_err)?;
        let saved = state
            .settings
            .lock()
            .await
            .set_voice_reply_clip(Some(name.clone()))
            .await;
        super::settings_voice::finish(&state, saved).await?;
        state
            .voice
            .reply_clip_changed(clip::info(&state.data_dir, Some(&name)));
        Ok(tts_value(&state))
    })
}

/// Stops speech and deletes the clip; replies stay on and the next sentence uses the default voice.
pub fn remove_reply_clip(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        state.voice.stop_speaking().await;
        let data_dir = state.data_dir.clone();
        tokio::task::spawn_blocking(move || clip::remove(&data_dir))
            .await
            .map_err(|err| IpcError::new("internal", err.to_string()))?
            .map_err(|err| {
                IpcError::new(
                    "internal",
                    format!("could not remove the reply voice: {err}"),
                )
            })?;
        let saved = state.settings.lock().await.set_voice_reply_clip(None).await;
        super::settings_voice::finish(&state, saved).await?;
        state.voice.reply_clip_changed(None);
        Ok(tts_value(&state))
    })
}

#[cfg(test)]
#[path = "voice.test.rs"]
mod tests;
