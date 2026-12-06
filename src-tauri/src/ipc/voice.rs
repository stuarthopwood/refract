// IPC handlers for the `voice.*` channels (#2500). Each one unpacks its argument and hands the work
// to `VoiceService`, which owns every piece of state; the settings channels live in `settings_voice.rs`.
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex, PoisonError};

use serde_json::Value;

use crate::store::registry::RegistryStore;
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

fn ipc_error(err: ServiceError) -> IpcError {
    IpcError::new(err.code, err.message)
}

fn status_value(status: &VoiceStatus) -> Value {
    serde_json::to_value(status).expect("VoiceStatus is always JSON-serialisable")
}

pub fn get_status(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move { Ok(status_value(&state.voice.status())) })
}

pub fn download(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let status = state.voice.download().await.map_err(ipc_error)?;
        Ok(status_value(&status))
    })
}

pub fn cancel_download(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        state.voice.cancel_download();
        Ok(Value::Null)
    })
}

pub fn remove_model(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let status = state.voice.remove_model().await.map_err(ipc_error)?;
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
        let enabled = state.settings.lock().await.get().voice.input_enabled;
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

#[cfg(test)]
#[path = "voice.test.rs"]
mod tests;
