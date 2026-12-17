use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::gemini::client::RawPage;
use crate::voice::gemini::errors::TransportFailure;
use crate::voice::gemini::key_store::MemoryKeyStore;
use crate::voice::gemini::models::RawModel;
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";

async fn make_state_with(keys: Arc<dyn KeyStore>) -> AppState {
    let dir =
        crate::test_scratch::path(format!("refract-voice-gemini-ipc-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: keys,
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

async fn make_state() -> AppState {
    make_state_with(crate::voice::test_support::memory_keys()).await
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

/// Serves one canned page and records how often it was asked and with which key.
struct FakeTransport {
    page: StdMutex<Option<Result<RawPage, TransportFailure>>>,
    calls: Arc<AtomicUsize>,
    seen_key: Arc<StdMutex<Option<String>>>,
}

impl ModelsTransport for FakeTransport {
    async fn list_page(
        &self,
        key: &ApiKey,
        _page_token: Option<&str>,
    ) -> Result<RawPage, TransportFailure> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        *self.seen_key.lock().unwrap() = Some(key.expose().to_owned());
        self.page.lock().unwrap().take().expect("one page only")
    }
}

fn live_model(id: &str) -> RawModel {
    RawModel {
        name: format!("models/{id}"),
        display_name: Some(format!("Name of {id}")),
        supported_generation_methods: vec!["bidiGenerateContent".to_owned()],
    }
}

struct Probe {
    calls: Arc<AtomicUsize>,
    built: Arc<AtomicUsize>,
    seen_key: Arc<StdMutex<Option<String>>>,
}

impl Probe {
    fn new() -> Self {
        Self {
            calls: Arc::new(AtomicUsize::new(0)),
            built: Arc::new(AtomicUsize::new(0)),
            seen_key: Arc::new(StdMutex::new(None)),
        }
    }

    async fn list(
        &self,
        keys: &Arc<dyn KeyStore>,
        page: Result<RawPage, TransportFailure>,
    ) -> Result<Value, GeminiError> {
        list_models_with(keys, VoiceMode::Live, || {
            self.built.fetch_add(1, Ordering::SeqCst);
            Ok(FakeTransport {
                page: StdMutex::new(Some(page)),
                calls: self.calls.clone(),
                seen_key: self.seen_key.clone(),
            })
        })
        .await
    }
}

fn store_secret(keys: &Arc<dyn KeyStore>) {
    keys.set(&ApiKey::new(SECRET).unwrap()).unwrap();
}

fn dispatcher() -> Dispatcher {
    let mut d = Dispatcher::new();
    register(&mut d);
    d
}

#[tokio::test]
async fn key_status_reports_only_whether_a_key_is_set() {
    let state = make_state().await;

    let before = key_status(state.clone(), vec![json!({})]).await.unwrap();
    assert_eq!(before, json!({ "set": false }));

    store_secret(&state.key_store);
    let after = key_status(state.clone(), vec![json!({})]).await.unwrap();
    assert_eq!(after, json!({ "set": true }));
    assert!(!after.to_string().contains(SECRET));
}

#[tokio::test]
async fn set_key_stores_it_and_clear_key_removes_it_and_is_idempotent() {
    let state = make_state().await;

    let cleared_empty = clear_key(state.clone(), vec![json!({})]).await.unwrap();
    assert_eq!(cleared_empty, json!({ "set": false }));

    let set = set_key(
        state.clone(),
        vec![json!({ "key": format!("  {SECRET}\n") })],
    )
    .await
    .unwrap();
    assert_eq!(set, json!({ "set": true }));
    let stored = state.key_store.get().unwrap().expect("key stored");
    assert_eq!(stored.expose(), SECRET);

    let replaced = set_key(state.clone(), vec![json!({ "key": "AIzaSy-another-key" })])
        .await
        .unwrap();
    assert_eq!(replaced, json!({ "set": true }));
    assert_eq!(
        state.key_store.get().unwrap().unwrap().expose(),
        "AIzaSy-another-key"
    );

    let cleared = clear_key(state.clone(), vec![json!({})]).await.unwrap();
    assert_eq!(cleared, json!({ "set": false }));
    assert!(state.key_store.get().unwrap().is_none());
    let again = clear_key(state.clone(), vec![json!({})]).await.unwrap();
    assert_eq!(again, json!({ "set": false }));
    let status = key_status(state, vec![json!({})]).await.unwrap();
    assert_eq!(status, json!({ "set": false }));
}

#[tokio::test]
async fn set_key_refuses_unusable_keys_without_storing_or_echoing_them() {
    let state = make_state().await;
    let bad = [
        json!({}),
        json!({ "key": 42 }),
        json!({ "key": "" }),
        json!({ "key": "   " }),
        json!({ "key": format!("{SECRET}\u{7}bell") }),
        json!({ "key": "k".repeat(513) }),
    ];
    for payload in bad {
        let err = set_key(state.clone(), vec![payload.clone()])
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid-argument", "{payload}");
        assert!(!err.message.contains(SECRET));
        assert!(!err.message.contains(&"k".repeat(20)));
    }
    assert!(state.key_store.get().unwrap().is_none());
    assert!(set_key(state, vec![]).await.is_err());
}

#[tokio::test]
async fn a_broken_credential_manager_is_keystore_unavailable_for_every_key_action() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    let d = dispatcher();
    for (channel, payload) in [
        ("voice.gemini.keyStatus", json!({})),
        ("voice.gemini.setKey", json!({ "key": SECRET })),
        ("voice.gemini.clearKey", json!({})),
        ("voice.gemini.listModels", json!({ "mode": "live" })),
    ] {
        let envelope = d.dispatch(channel, state.clone(), vec![payload]).await;
        assert_eq!(envelope["ok"], json!(false), "{channel}");
        assert_eq!(
            envelope["error"]["code"],
            json!("keystore_unavailable"),
            "{channel}"
        );
        assert!(!envelope.to_string().contains(SECRET));
    }
}

#[tokio::test]
async fn list_models_without_a_key_builds_no_client_and_calls_no_transport() {
    let keys: Arc<dyn KeyStore> = Arc::new(MemoryKeyStore::default());
    let probe = Probe::new();

    let err = probe.list(&keys, Ok(RawPage::default())).await.unwrap_err();

    assert_eq!(err, GeminiError::MissingKey);
    assert_eq!(probe.built.load(Ordering::SeqCst), 0);
    assert_eq!(probe.calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn the_list_models_handler_with_no_key_answers_missing_key_over_the_ipc_envelope() {
    let state = make_state().await;
    let envelope = dispatcher()
        .dispatch(
            "voice.gemini.listModels",
            state,
            vec![json!({ "mode": "live" })],
        )
        .await;
    assert_eq!(envelope["ok"], json!(false));
    assert_eq!(envelope["error"]["code"], json!("gemini_missing_key"));
}

#[tokio::test]
async fn list_models_rejects_a_missing_or_unknown_mode() {
    let state = make_state().await;
    store_secret(&state.key_store);
    for payload in [
        json!({}),
        json!({ "mode": "karaoke" }),
        json!({ "mode": 3 }),
    ] {
        let err = list_models(state.clone(), vec![payload]).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn a_newer_model_in_the_list_is_offered_with_no_code_change() {
    let keys: Arc<dyn KeyStore> = Arc::new(MemoryKeyStore::default());
    store_secret(&keys);
    let probe = Probe::new();
    let page = RawPage {
        models: vec![live_model("gemini-4-live"), live_model("gemini-9-live")],
        next_page_token: None,
    };

    let answer = probe.list(&keys, Ok(page)).await.unwrap();

    assert_eq!(answer["mode"], json!("live"));
    assert_eq!(answer["defaultModelId"], json!("gemini-4-live"));
    assert_eq!(
        answer["models"],
        json!([
            { "id": "gemini-4-live", "displayName": "Name of gemini-4-live" },
            { "id": "gemini-9-live", "displayName": "Name of gemini-9-live" },
        ])
    );
    assert_eq!(probe.built.load(Ordering::SeqCst), 1);
    assert_eq!(probe.calls.load(Ordering::SeqCst), 1);
    assert_eq!(probe.seen_key.lock().unwrap().as_deref(), Some(SECRET));
    assert!(!answer.to_string().contains(SECRET));
}

#[tokio::test]
async fn a_list_with_only_a_newer_model_defaults_to_it() {
    let keys: Arc<dyn KeyStore> = Arc::new(MemoryKeyStore::default());
    store_secret(&keys);
    let page = RawPage {
        models: vec![live_model("gemini-9-live")],
        next_page_token: None,
    };

    let answer = Probe::new().list(&keys, Ok(page)).await.unwrap();

    assert_eq!(answer["defaultModelId"], json!("gemini-9-live"));
}

#[tokio::test]
async fn transport_failures_reach_the_ipc_error_shape_with_their_typed_codes() {
    let keys: Arc<dyn KeyStore> = Arc::new(MemoryKeyStore::default());
    store_secret(&keys);
    let cases = [
        (
            TransportFailure::Http {
                status: 403,
                body: String::new(),
            },
            "gemini_invalid_key",
        ),
        (TransportFailure::Network, "gemini_offline"),
        (TransportFailure::Malformed, "gemini_error"),
        (
            TransportFailure::Http {
                status: 429,
                body: format!("{{\"error\":{{\"message\":\"quota hit for {SECRET}\"}}}}"),
            },
            "gemini_rate_limited",
        ),
        (
            TransportFailure::Http {
                status: 500,
                body: String::new(),
            },
            "gemini_error",
        ),
    ];
    for (failure, code) in cases {
        let err = Probe::new().list(&keys, Err(failure)).await.unwrap_err();
        let ipc = gemini_error(err);
        assert_eq!(ipc.code, code);
        assert!(!ipc.message.contains(SECRET), "{code}: {}", ipc.message);
    }
}

#[tokio::test]
async fn a_failed_transport_setup_is_the_generic_error_not_offline() {
    let keys: Arc<dyn KeyStore> = Arc::new(MemoryKeyStore::default());
    store_secret(&keys);
    let err =
        list_models_with::<FakeTransport>(&keys, VoiceMode::Live, || Err(GeminiError::ClientSetup))
            .await
            .unwrap_err();
    assert_eq!(gemini_error(err).code, "gemini_error");
}

#[tokio::test]
async fn resolve_provider_covers_saved_choice_key_and_the_local_once_flag() {
    let state = make_state().await;
    let resolve = |payload: Value| resolve_provider_handler(state.clone(), vec![payload]);

    let unset_no_key = resolve(json!({ "mode": "live", "localOnce": false }))
        .await
        .unwrap();
    assert_eq!(unset_no_key, json!({ "provider": "local" }));

    state
        .settings
        .lock()
        .await
        .set_voice_provider(VoiceMode::Live, Some(VoiceProvider::Gemini))
        .await
        .unwrap();
    let missing = resolve(json!({ "mode": "live", "localOnce": false }))
        .await
        .unwrap_err();
    assert_eq!(missing.code, "gemini_missing_key");
    let once = resolve(json!({ "mode": "live", "localOnce": true }))
        .await
        .unwrap();
    assert_eq!(once, json!({ "provider": "local" }));

    store_secret(&state.key_store);
    let gemini = resolve(json!({ "mode": "live", "localOnce": false }))
        .await
        .unwrap();
    assert_eq!(gemini, json!({ "provider": "gemini" }));
    let forced_local = resolve(json!({ "mode": "live", "localOnce": true }))
        .await
        .unwrap();
    assert_eq!(forced_local, json!({ "provider": "local" }));
    let other_mode = resolve(json!({ "mode": "dictation", "localOnce": false }))
        .await
        .unwrap();
    assert_eq!(other_mode, json!({ "provider": "gemini" }));

    state
        .settings
        .lock()
        .await
        .set_voice_provider(VoiceMode::Live, Some(VoiceProvider::Local))
        .await
        .unwrap();
    let saved_local = resolve(json!({ "mode": "live", "localOnce": false }))
        .await
        .unwrap();
    assert_eq!(saved_local, json!({ "provider": "local" }));
}

#[tokio::test]
async fn resolve_provider_validates_its_arguments() {
    let state = make_state().await;
    for payload in [
        json!({}),
        json!({ "mode": "nope", "localOnce": false }),
        json!({ "mode": "live", "localOnce": "yes" }),
    ] {
        let err = resolve_provider_handler(state.clone(), vec![payload])
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn a_local_choice_still_resolves_when_the_credential_manager_is_broken() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    let answer = resolve_provider_handler(
        state.clone(),
        vec![json!({ "mode": "live", "localOnce": true })],
    )
    .await
    .unwrap();
    assert_eq!(answer, json!({ "provider": "local" }));
}

#[tokio::test]
async fn the_key_never_reaches_settings_json() {
    let state = make_state().await;
    set_key(state.clone(), vec![json!({ "key": SECRET })])
        .await
        .unwrap();
    state
        .settings
        .lock()
        .await
        .set_voice_provider(VoiceMode::Live, Some(VoiceProvider::Gemini))
        .await
        .unwrap();

    let disk = tokio::fs::read_to_string(state.data_dir.join("settings.json"))
        .await
        .expect("settings.json is written");

    assert!(!disk.contains(SECRET));
}

#[tokio::test]
async fn every_command_is_registered_on_the_dispatcher() {
    let state = make_state().await;
    let d = dispatcher();
    for channel in [
        "voice.gemini.keyStatus",
        "voice.gemini.setKey",
        "voice.gemini.clearKey",
        "voice.gemini.resolveProvider",
    ] {
        let envelope = d.dispatch(channel, state.clone(), vec![json!({})]).await;
        assert_ne!(envelope["error"]["code"], json!("unsupported"), "{channel}");
    }
}
