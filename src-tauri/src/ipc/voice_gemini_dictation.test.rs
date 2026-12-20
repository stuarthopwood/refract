use std::sync::atomic::Ordering;
use std::sync::Mutex as StdMutex;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::error::VoiceError;
use crate::voice::gemini::errors::TransportFailure;
use crate::voice::gemini::key_store::{KeyStore, KeyStoreError};
use crate::voice::sidecar::ClipRecording;
use crate::voice::test_support::Fakes;

const SECRET: &str = crate::voice::test_support::TEST_API_KEY;

async fn make_state_with(keys: Arc<dyn KeyStore>) -> AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-voice-dictation-ipc-{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("open registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: keys,
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

async fn make_state() -> AppState {
    make_state_with(crate::voice::test_support::memory_keys()).await
}

fn put_key(state: &AppState) {
    state.key_store.set(&ApiKey::new(SECRET).unwrap()).unwrap();
}

async fn choose(state: &AppState, provider: Option<VoiceProvider>) {
    state
        .settings
        .lock()
        .await
        .set_voice_provider(VoiceMode::Dictation, provider)
        .await
        .unwrap();
}

struct BrokenKeys;

impl KeyStore for BrokenKeys {
    fn get(&self) -> Result<Option<ApiKey>, KeyStoreError> {
        Err(KeyStoreError)
    }
    fn set(&self, _key: &ApiKey) -> Result<(), KeyStoreError> {
        Err(KeyStoreError)
    }
    fn clear(&self) -> Result<(), KeyStoreError> {
        Err(KeyStoreError)
    }
}

/// Answers every request with one canned transcript, or with `failure` when set, and records the
/// model and body it was sent.
#[derive(Default)]
struct FakeTransport {
    calls: StdMutex<Vec<(String, Value)>>,
    failure: Option<TransportFailure>,
}

impl FakeTransport {
    fn failing(failure: TransportFailure) -> Self {
        Self {
            failure: Some(failure),
            ..Self::default()
        }
    }
}

impl TranscribeTransport for Arc<FakeTransport> {
    async fn generate(
        &self,
        _key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<Value, TransportFailure> {
        self.calls
            .lock()
            .unwrap()
            .push((model.to_owned(), body.clone()));
        if let Some(failure) = &self.failure {
            return Err(failure.clone());
        }
        Ok(json!({ "candidates": [{ "content": { "parts": [{ "text": " hello there " }] } }] }))
    }
}

fn clip(pcm: Vec<u8>) -> ClipRecording {
    ClipRecording { pcm, seconds: 1.0 }
}

#[tokio::test]
async fn dictation_takes_the_gemini_route_with_the_chosen_model_when_it_resolves() {
    let state = make_state().await;
    put_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;
    state
        .settings
        .lock()
        .await
        .set_voice_model(VoiceMode::Dictation, Some("gemini-9-transcribe".to_owned()))
        .await
        .unwrap();

    let Route::Gemini { key, model } = dictation_route(&state, false).await.unwrap() else {
        panic!("expected the Gemini route");
    };

    assert_eq!(key.expose(), SECRET);
    assert_eq!(model, "gemini-9-transcribe");
}

#[tokio::test]
async fn the_default_model_applies_when_none_is_chosen() {
    let state = make_state().await;
    put_key(&state);

    let Route::Gemini { model, .. } = dictation_route(&state, false).await.unwrap() else {
        panic!("a stored key with no saved choice resolves to Gemini");
    };

    assert_eq!(model, DEFAULT_DICTATION_MODEL);
}

#[tokio::test]
async fn local_once_goes_local_even_with_gemini_chosen_and_a_key() {
    let state = make_state().await;
    put_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;

    assert!(matches!(
        dictation_route(&state, true).await.unwrap(),
        Route::Local
    ));
    let handled = start_if_gemini(&state, "s1", true, true).await.unwrap();
    assert!(!handled, "localOnce leaves the recording to the local path");
}

#[tokio::test]
async fn a_saved_local_choice_goes_local_without_reading_the_key_store() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    choose(&state, Some(VoiceProvider::Local)).await;

    assert!(matches!(
        dictation_route(&state, false).await.unwrap(),
        Route::Local
    ));
    assert!(!start_if_gemini(&state, "s1", true, false).await.unwrap());
}

#[tokio::test]
async fn with_no_key_and_no_choice_dictation_stays_local() {
    let state = make_state().await;

    assert!(matches!(
        dictation_route(&state, false).await.unwrap(),
        Route::Local
    ));
    assert!(!start_if_gemini(&state, "s1", true, false).await.unwrap());
}

#[tokio::test]
async fn an_unchosen_provider_survives_a_broken_credential_manager_but_a_gemini_choice_does_not() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    assert!(matches!(
        dictation_route(&state, false).await.unwrap(),
        Route::Local
    ));

    choose(&state, Some(VoiceProvider::Gemini)).await;
    let err = dictation_route(&state, false).await.err().unwrap();
    assert_eq!(err, GeminiError::KeyStore);
}

#[tokio::test]
async fn a_gemini_choice_without_a_key_is_a_missing_key_error() {
    let state = make_state().await;
    choose(&state, Some(VoiceProvider::Gemini)).await;

    let err = start_if_gemini(&state, "s1", true, false)
        .await
        .err()
        .unwrap();

    assert_eq!(err.code, GeminiError::MissingKey.code());
}

#[tokio::test]
async fn a_gemini_route_with_a_key_takes_the_recording_without_any_local_model() {
    // The fake sidecar never answers the version probe, so its 5 s wait runs on the paused clock.
    tokio::time::pause();
    for saved in [Some(VoiceProvider::Gemini), None] {
        let base = make_state().await;
        let fakes = Fakes::default();
        let state = AppState {
            voice: fakes.service(base.data_dir.clone()),
            ..base
        };
        put_key(&state);
        choose(&state, saved).await;

        let handled = start_if_gemini(&state, "s1", true, false).await.unwrap();

        assert!(
            handled,
            "saved choice {saved:?} with a key resolves to Gemini"
        );
        // One capture-only sidecar; no model download.
        assert_eq!(fakes.spawns.load(Ordering::SeqCst), 1, "{saved:?}");
        assert_eq!(fakes.downloads.load(Ordering::SeqCst), 0, "{saved:?}");
    }
}

#[tokio::test]
async fn voice_input_turned_off_leaves_the_refusal_to_the_local_path_and_reads_no_key() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    choose(&state, Some(VoiceProvider::Gemini)).await;

    assert!(!start_if_gemini(&state, "s1", false, false).await.unwrap());
}

#[test]
fn local_once_is_false_when_absent_or_null_and_must_otherwise_be_a_boolean() {
    assert!(!local_once_arg(&[json!({ "sessionId": "s" })]).unwrap());
    assert!(!local_once_arg(&[json!({ "localOnce": null })]).unwrap());
    assert!(local_once_arg(&[json!({ "localOnce": true })]).unwrap());
    assert!(!local_once_arg(&[json!({ "localOnce": false })]).unwrap());
    for bad in [json!("true"), json!(1), json!({})] {
        let err = local_once_arg(&[json!({ "localOnce": bad })]).unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn the_closure_transcribes_the_clip_as_a_wav_with_the_chosen_model() {
    let transport = Arc::new(FakeTransport::default());
    let transcribe = transcribe_closure(
        ApiKey::new(SECRET).unwrap(),
        "gemini-9-transcribe".to_owned(),
        Arc::clone(&transport),
    );
    let pcm = vec![1u8; 32_000];

    let transcript = transcribe(clip(pcm.clone())).await.unwrap();

    assert_eq!(transcript.text, "hello there");
    assert_eq!(transcript.model, "gemini-9-transcribe");
    assert_eq!(transcript.audio_seconds, 1.0);
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    let (model, body) = &calls[0];
    assert_eq!(model, "gemini-9-transcribe");
    let data = body["contents"][0]["parts"][1]["inlineData"]["data"]
        .as_str()
        .unwrap();
    assert_eq!(BASE64.decode(data).unwrap(), encode_wav(16_000, &pcm));
    assert!(!body.to_string().contains(SECRET));
}

#[tokio::test]
async fn a_malformed_model_is_refused_before_anything_is_sent() {
    let transport = Arc::new(FakeTransport::default());
    let transcribe = transcribe_closure(
        ApiKey::new(SECRET).unwrap(),
        "../other".to_owned(),
        Arc::clone(&transport),
    );

    let failed = transcribe(clip(vec![1u8; 32_000])).await.unwrap_err();

    assert_eq!(failed.error, GeminiError::ClientSetup);
    assert_eq!(failed.model, "../other");
    assert_eq!(failed.audio_seconds, 0.0);
    assert_eq!(failed.usage_metadata, None);
    assert!(transport.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_failed_upload_still_reports_the_model_and_the_clip_seconds() {
    let transport = Arc::new(FakeTransport::failing(TransportFailure::Network));
    let transcribe = transcribe_closure(
        ApiKey::new(SECRET).unwrap(),
        "gemini-9-transcribe".to_owned(),
        Arc::clone(&transport),
    );

    let failed = transcribe(clip(vec![1u8; 32_000])).await.unwrap_err();

    assert_eq!(failed.error, GeminiError::Offline);
    assert_eq!(failed.model, "gemini-9-transcribe");
    assert_eq!(failed.audio_seconds, 1.0);
    assert_eq!(failed.usage_metadata, None);
}

#[test]
fn an_outdated_sidecar_maps_to_the_typed_gemini_error() {
    let err = cloud_start_error(CloudAudioError::Outdated);

    assert_eq!(err.code, "gemini_sidecar_outdated");
}

#[test]
fn an_ordinary_voice_failure_keeps_its_voice_code() {
    let err = cloud_start_error(CloudAudioError::Voice(VoiceError::Busy(
        "Another dictation is in progress".to_owned(),
    )));

    assert_eq!(err.code, "busy");
}
