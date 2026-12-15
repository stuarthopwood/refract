// IPC handlers for the `voice.gemini.*` channels (#2931): key status, set and clear, the model
// list and provider resolution. No answer, error or log here ever holds the key.
use std::sync::Arc;

use serde_json::{json, Value};

use crate::voice::gemini::client::{GeminiClient, ModelsTransport, ReqwestTransport};
use crate::voice::gemini::key_store::{KeyStore, KeyStoreError};
use crate::voice::gemini::resolve::resolve_provider;
use crate::voice::gemini::{ApiKey, GeminiError, VoiceMode, VoiceProvider};

use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("voice.gemini.keyStatus", key_status);
    d.register("voice.gemini.setKey", set_key);
    d.register("voice.gemini.clearKey", clear_key);
    d.register("voice.gemini.listModels", list_models);
    d.register("voice.gemini.resolveProvider", resolve_provider_handler);
}

fn gemini_error(err: GeminiError) -> IpcError {
    IpcError::new(err.code(), err.to_string())
}

/// Runs a blocking key-store call off the async runtime; any failure is `keystore_unavailable`.
async fn on_store<T: Send + 'static>(
    store: &Arc<dyn KeyStore>,
    work: impl FnOnce(&dyn KeyStore) -> Result<T, KeyStoreError> + Send + 'static,
) -> Result<T, GeminiError> {
    let store = Arc::clone(store);
    tokio::task::spawn_blocking(move || work(store.as_ref()))
        .await
        .map_err(|_| GeminiError::KeyStore)?
        .map_err(|_| GeminiError::KeyStore)
}

async fn stored_key(store: &Arc<dyn KeyStore>) -> Result<Option<ApiKey>, GeminiError> {
    on_store(store, |store| store.get()).await
}

fn mode_arg(channel: &str, args: &[Value]) -> Result<VoiceMode, IpcError> {
    let raw = args
        .first()
        .and_then(|payload| payload.get("mode"))
        .ok_or_else(|| invalid_argument(format!("{channel} expects a mode field")))?;
    serde_json::from_value(raw.clone())
        .map_err(|_| invalid_argument(format!("{channel}: mode is not a recognised value")))
}

/// Lists the account's models for `mode`. `make_transport` runs only once a key is stored, so
/// no client or network object exists for a key-less request.
pub async fn list_models_with<T: ModelsTransport>(
    store: &Arc<dyn KeyStore>,
    mode: VoiceMode,
    make_transport: impl FnOnce() -> Result<T, GeminiError>,
) -> Result<Value, GeminiError> {
    let key = stored_key(store).await?.ok_or(GeminiError::MissingKey)?;
    let client = GeminiClient::new(key, make_transport()?);
    let list = client.list_models(mode).await?;
    Ok(serde_json::to_value(list).expect("GeminiModelList is always JSON-serialisable"))
}

fn key_status(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let set = stored_key(&state.key_store)
            .await
            .map_err(gemini_error)?
            .is_some();
        Ok(json!({ "set": set }))
    })
}

fn set_key(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let raw = args
            .first()
            .and_then(|payload| payload.get("key"))
            .and_then(Value::as_str)
            .ok_or_else(|| invalid_argument("voice.gemini.setKey expects { key: string }"))?;
        let key = ApiKey::new(raw)
            .map_err(|why| invalid_argument(format!("voice.gemini.setKey: {why}")))?;
        on_store(&state.key_store, move |store| store.set(&key))
            .await
            .map_err(gemini_error)?;
        Ok(json!({ "set": true }))
    })
}

fn clear_key(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        on_store(&state.key_store, |store| store.clear())
            .await
            .map_err(gemini_error)?;
        Ok(json!({ "set": false }))
    })
}

fn list_models(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let mode = mode_arg("voice.gemini.listModels", &args)?;
        list_models_with(&state.key_store, mode, ReqwestTransport::new)
            .await
            .map_err(gemini_error)
    })
}

fn resolve_provider_handler(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const CHANNEL: &str = "voice.gemini.resolveProvider";
        let mode = mode_arg(CHANNEL, &args)?;
        let local_once = match args.first().and_then(|payload| payload.get("localOnce")) {
            None | Some(Value::Null) => false,
            Some(Value::Bool(flag)) => *flag,
            Some(_) => {
                return Err(invalid_argument(format!(
                    "{CHANNEL} expects localOnce to be a boolean"
                )))
            }
        };
        let saved = state.settings.lock().await.get().voice.gemini.provider(mode);
        // A local choice never needs the key store, so a broken Credential Manager cannot block it.
        let key_set = if local_once || saved == Some(VoiceProvider::Local) {
            false
        } else {
            stored_key(&state.key_store)
                .await
                .map_err(gemini_error)?
                .is_some()
        };
        let provider = resolve_provider(saved, key_set, local_once).map_err(gemini_error)?;
        Ok(json!({ "provider": provider }))
    })
}

#[cfg(test)]
#[path = "voice_gemini.test.rs"]
mod tests;
