use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::gemini::errors::{FailureDetail, TransportFailure};
use crate::voice::gemini::key_store::MemoryKeyStore;
use crate::voice::gemini::voices::{RawVoice, RawVoicePage};
use crate::voice::gemini::ApiKey;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::{Mutex as AsyncMutex, Notify};

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";
const REPLACEMENT_KEY: &str = "AIzaSy-second-test-key-9876543210";

async fn make_state() -> AppState {
    let dir = crate::test_scratch::path(format!(
        "refract-voice-gemini-voices-ipc-{}",
        uuid::Uuid::new_v4()
    ));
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
        key_store: Arc::new(MemoryKeyStore::default()),
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

fn store_secret(state: &AppState) {
    state.key_store.set(&ApiKey::new(SECRET).unwrap()).unwrap();
}

/// Answers from canned data and counts every request.
struct Fake {
    known: Vec<&'static str>,
    failure: Option<TransportFailure>,
    catalog: Vec<RawVoice>,
    calls: Arc<AtomicUsize>,
    gate: Option<Gate>,
}

/// Holds one fetch open at the transport: it signals `reached`, then waits for `release`.
struct Gate {
    reached: Arc<Notify>,
    release: Arc<Notify>,
}

impl Fake {
    fn knowing(known: &[&'static str], calls: &Arc<AtomicUsize>) -> Self {
        Self {
            known: known.to_vec(),
            failure: None,
            catalog: Vec::new(),
            calls: calls.clone(),
            gate: None,
        }
    }

    fn failing(calls: &Arc<AtomicUsize>) -> Self {
        Self {
            failure: Some(TransportFailure::Http {
                status: 429,
                body: String::new(),
            }),
            ..Self::knowing(&[], calls)
        }
    }
}

impl VoicesTransport for Fake {
    async fn list_prebuilt_page(
        &self,
        _key: &ApiKey,
        _page_token: Option<&str>,
    ) -> Result<RawVoicePage, TransportFailure> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if let Some(gate) = &self.gate {
            gate.reached.notify_one();
            gate.release.notified().await;
        }
        match &self.failure {
            Some(failure) => Err(failure.clone()),
            None => Ok(RawVoicePage {
                voices: self.catalog.clone(),
                next_page_token: None,
            }),
        }
    }

    async fn get_voice(&self, _key: &ApiKey, id: &str) -> Result<RawVoice, TransportFailure> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if let Some(failure) = &self.failure {
            return Err(failure.clone());
        }
        if self.known.contains(&id) {
            Ok(RawVoice {
                id: Some(id.to_owned()),
                ..RawVoice::default()
            })
        } else {
            Err(TransportFailure::Http {
                status: 404,
                body: String::new(),
            })
        }
    }
}

/// A transport factory that records whether it was ever asked for a transport.
fn factory(fake: Fake, built: &Arc<AtomicUsize>) -> impl FnOnce() -> Result<Fake, GeminiError> {
    let built = built.clone();
    move || {
        built.fetch_add(1, Ordering::SeqCst);
        Ok(fake)
    }
}

fn counter() -> Arc<AtomicUsize> {
    Arc::new(AtomicUsize::new(0))
}

async fn voices_of(state: &AppState) -> Vec<(String, CustomVoiceStatus)> {
    state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .custom_voices
        .iter()
        .map(|voice| (voice.id.clone(), voice.status))
        .collect()
}

async fn add(
    state: &AppState,
    id: &str,
    name: &str,
    fake: Fake,
) -> (Result<Value, IpcError>, usize) {
    let built = counter();
    let result = add_custom_voice_with(state, id, name, factory(fake, &built)).await;
    (result, built.load(Ordering::SeqCst))
}

#[tokio::test]
async fn a_known_voice_is_stored_checked_with_its_trimmed_name() {
    let state = make_state().await;
    store_secret(&state);
    let calls = counter();

    let (result, built) = add(
        &state,
        "voice_mine",
        "  My voice ",
        Fake::knowing(&["voice_mine"], &calls),
    )
    .await;

    let settings = result.unwrap();
    assert_eq!(built, 1);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(
        settings["voiceGeminiCustomVoices"],
        json!([{ "id": "voice_mine", "displayName": "My voice", "status": "checked" }])
    );
    assert!(!settings.to_string().contains(SECRET));
}

#[tokio::test]
async fn an_unknown_voice_is_refused_with_googles_answer_and_nothing_is_stored() {
    let state = make_state().await;
    store_secret(&state);
    let calls = counter();

    let (result, _) = add(&state, "voice_gone", "Gone", Fake::knowing(&[], &calls)).await;

    let err = result.unwrap_err();
    assert_eq!(err.code, "invalid-argument");
    assert_eq!(err.message, "Google has no voice with this ID.");
    assert!(voices_of(&state).await.is_empty());
}

#[tokio::test]
async fn a_malformed_or_voicekey_id_is_refused_before_any_transport_is_built() {
    let state = make_state().await;
    store_secret(&state);
    let calls = counter();

    for bad in [
        "voicekey_abc123",
        "abc",
        "voice_",
        "voice_has space",
        "voice_a/../b",
        "",
    ] {
        let (result, built) = add(&state, bad, "Name", Fake::knowing(&[], &calls)).await;
        let err = result.unwrap_err();
        assert_eq!(err.code, "invalid-argument", "{bad}");
        assert_eq!(built, 0, "{bad}");
    }
    let (voicekey, _) = add(
        &state,
        "voicekey_abc123",
        "Name",
        Fake::knowing(&[], &calls),
    )
    .await;
    assert!(voicekey.unwrap_err().message.contains("voicekey_"));
    let (malformed, _) = add(&state, "abc", "Name", Fake::knowing(&[], &calls)).await;
    assert!(malformed.unwrap_err().message.contains("voice_"));
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert!(voices_of(&state).await.is_empty());
}

#[tokio::test]
async fn name_rules_and_duplicates_are_refused_without_a_request() {
    let state = make_state().await;
    store_secret(&state);
    let calls = counter();
    add(
        &state,
        "voice_one",
        "One",
        Fake::knowing(&["voice_one"], &calls),
    )
    .await
    .0
    .unwrap();
    let before = calls.load(Ordering::SeqCst);

    for (id, name) in [
        ("voice_two", "   "),
        ("voice_two", "x".repeat(41).as_str()),
        ("voice_one", "Again"),
    ] {
        let (result, built) = add(&state, id, name, Fake::knowing(&["voice_two"], &calls)).await;
        assert_eq!(result.unwrap_err().code, "invalid-argument", "{id} {name}");
        assert_eq!(built, 0);
    }
    assert_eq!(calls.load(Ordering::SeqCst), before);
    assert_eq!(voices_of(&state).await.len(), 1);
}

#[tokio::test]
async fn with_no_key_a_voice_is_stored_not_checked_and_nothing_is_called() {
    let state = make_state().await;
    let calls = counter();

    let (result, built) = add(
        &state,
        "voice_offline",
        "Offline",
        Fake::knowing(&[], &calls),
    )
    .await;

    result.unwrap();
    assert_eq!(built, 0);
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert_eq!(
        voices_of(&state).await,
        vec![("voice_offline".to_owned(), CustomVoiceStatus::NotChecked)]
    );
}

#[tokio::test]
async fn a_typed_failure_while_adding_is_reported_and_stores_nothing() {
    let state = make_state().await;
    store_secret(&state);
    let calls = counter();

    let (result, _) = add(&state, "voice_busy", "Busy", Fake::failing(&calls)).await;

    let err = result.unwrap_err();
    assert!(err.code.starts_with("gemini_"), "{}", err.code);
    assert!(!err.message.contains(SECRET));
    assert!(voices_of(&state).await.is_empty());
}

#[tokio::test]
async fn a_refused_lookup_reaches_the_renderer_with_its_status_and_reason_but_not_the_key() {
    let state = make_state().await;
    store_secret(&state);
    let body = format!(r#"{{"error":{{"message":"Voice refused for key {SECRET}"}}}}"#);
    let fake = Fake {
        failure: Some(TransportFailure::Http { status: 500, body }),
        ..Fake::knowing(&[], &counter())
    };

    let (result, _) = add(&state, "voice_s178vb19ruqy", "Mine", fake).await;

    let err = result.unwrap_err();
    assert_eq!(
        err.message,
        "Gemini returned an error (status 500). \
         Google said: Voice refused for key <redacted>."
    );
    let wire = err.to_value();
    assert_eq!(wire["code"], json!("gemini_error"));
    assert_eq!(wire["status"], json!(500));
    assert_eq!(wire["reason"], json!("Voice refused for key <redacted>"));
    assert!(wire.get("model").is_none());
    assert!(!wire.to_string().contains(SECRET));
}

#[tokio::test]
async fn an_error_with_no_detail_is_only_a_code_and_a_message_on_the_wire() {
    let state = make_state().await;
    store_secret(&state);
    let fake = Fake {
        failure: Some(TransportFailure::Network),
        ..Fake::knowing(&[], &counter())
    };

    let (result, _) = add(&state, "voice_offline", "Offline", fake).await;

    let wire = result.unwrap_err().to_value();
    let keys: Vec<_> = wire.as_object().unwrap().keys().collect();
    assert_eq!(keys, ["code", "message"]);
}

#[tokio::test]
async fn removing_the_selected_voice_resets_the_live_voice_and_removal_is_idempotent() {
    let state = make_state().await;
    for id in ["voice_a", "voice_b"] {
        add(&state, id, id, Fake::knowing(&[], &counter()))
            .await
            .0
            .unwrap();
    }
    state
        .settings
        .lock()
        .await
        .set_voice_live_voice("voice_a".into())
        .await
        .unwrap();

    let kept = voice_gemini_remove_custom_voice(state.clone(), vec![json!({ "id": "voice_b" })])
        .await
        .unwrap();
    assert_eq!(kept["voiceLiveVoice"], json!("voice_a"));

    let cleared = voice_gemini_remove_custom_voice(state.clone(), vec![json!({ "id": "voice_a" })])
        .await
        .unwrap();
    assert_eq!(cleared["voiceLiveVoice"], json!("Orus"));
    assert_eq!(cleared["voiceGeminiCustomVoices"], json!([]));
    voice_gemini_remove_custom_voice(state, vec![json!({ "id": "voice_a" })])
        .await
        .unwrap();
}

#[tokio::test]
async fn checking_with_no_key_is_missing_key_and_changes_nothing() {
    let state = make_state().await;
    add(&state, "voice_a", "A", Fake::knowing(&[], &counter()))
        .await
        .0
        .unwrap();
    let built = counter();

    let err = check_custom_voices_with(&state, factory(Fake::knowing(&[], &counter()), &built))
        .await
        .unwrap_err();

    assert_eq!(err.code, "gemini_missing_key");
    assert_eq!(built.load(Ordering::SeqCst), 0);
    assert_eq!(voices_of(&state).await[0].1, CustomVoiceStatus::NotChecked);
}

#[tokio::test]
async fn checking_marks_found_voices_checked_and_unknown_ones_unavailable_and_skips_the_rest() {
    let state = make_state().await;
    for id in ["voice_found", "voice_lost", "voice_done"] {
        add(&state, id, id, Fake::knowing(&[], &counter()))
            .await
            .0
            .unwrap();
    }
    store_secret(&state);
    let seeded = counter();
    // `voice_done` was verified earlier, so the check must not ask about it again.
    state
        .settings
        .lock()
        .await
        .set_custom_voice_statuses(&[("voice_done".to_owned(), CustomVoiceStatus::Checked)])
        .await
        .unwrap();
    let built = counter();

    let result = check_custom_voices_with(
        &state,
        factory(Fake::knowing(&["voice_found"], &seeded), &built),
    )
    .await
    .unwrap();

    assert_eq!(seeded.load(Ordering::SeqCst), 2);
    assert_eq!(
        result["voiceGeminiCustomVoices"],
        json!([
            { "id": "voice_found", "displayName": "voice_found", "status": "checked" },
            { "id": "voice_lost", "displayName": "voice_lost", "status": "unavailable" },
            { "id": "voice_done", "displayName": "voice_done", "status": "checked" },
        ])
    );
}

#[tokio::test]
async fn a_typed_failure_while_checking_leaves_every_status_unchanged() {
    let state = make_state().await;
    for id in ["voice_a", "voice_b"] {
        add(&state, id, id, Fake::knowing(&[], &counter()))
            .await
            .0
            .unwrap();
    }
    store_secret(&state);

    let err = check_custom_voices_with(&state, factory(Fake::failing(&counter()), &counter()))
        .await
        .unwrap_err();

    assert!(err.code.starts_with("gemini_"), "{}", err.code);
    assert!(voices_of(&state)
        .await
        .iter()
        .all(|(_, status)| *status == CustomVoiceStatus::NotChecked));
}

#[tokio::test]
async fn listing_with_no_key_builds_no_transport_and_with_a_key_keeps_the_api_order() {
    let state = make_state().await;
    let built = counter();
    let mut fake = Fake::knowing(&[], &counter());
    fake.catalog = vec![
        RawVoice {
            id: Some("Zephyr".into()),
            display_name: Some("Zephyr".into()),
            description: Some("Bright".into()),
        },
        RawVoice {
            id: Some("Kore".into()),
            ..RawVoice::default()
        },
    ];

    let err = list_voices_with(&state, factory(fake, &built))
        .await
        .unwrap_err();
    assert_eq!(err, GeminiError::MissingKey);
    assert_eq!(built.load(Ordering::SeqCst), 0);

    store_secret(&state);
    let mut fake = Fake::knowing(&[], &counter());
    fake.catalog = vec![
        RawVoice {
            id: Some("Zephyr".into()),
            display_name: Some("Zephyr".into()),
            description: Some("Bright".into()),
        },
        RawVoice {
            id: Some("Kore".into()),
            ..RawVoice::default()
        },
    ];
    let listed = list_voices_with(&state, factory(fake, &built))
        .await
        .unwrap();
    assert_eq!(
        listed,
        json!({ "voices": [
            { "id": "Zephyr", "displayName": "Zephyr", "descriptor": "Bright", "stock": true },
            { "id": "Kore", "displayName": "Kore", "descriptor": null, "stock": true },
        ]})
    );
    assert_eq!(
        state.voice.gemini_catalog(),
        Some(vec!["Zephyr".to_owned(), "Kore".to_owned()])
    );
}

#[tokio::test]
async fn a_failed_fetch_keeps_the_earlier_catalog_and_a_new_success_replaces_it() {
    let state = make_state().await;
    store_secret(&state);
    let built = counter();
    let mut fake = Fake::knowing(&[], &counter());
    fake.catalog = vec![RawVoice {
        id: Some("Kore".into()),
        ..RawVoice::default()
    }];
    list_voices_with(&state, factory(fake, &built))
        .await
        .unwrap();

    let failing = Fake::failing(&counter());
    list_voices_with(&state, factory(failing, &built))
        .await
        .unwrap_err();
    assert_eq!(state.voice.gemini_catalog(), Some(vec!["Kore".to_owned()]));

    let mut fake = Fake::knowing(&[], &counter());
    fake.catalog = vec![RawVoice {
        id: Some("Puck".into()),
        ..RawVoice::default()
    }];
    list_voices_with(&state, factory(fake, &built))
        .await
        .unwrap();
    assert_eq!(state.voice.gemini_catalog(), Some(vec!["Puck".to_owned()]));
}

fn catalog_of(ids: &[&str]) -> Vec<RawVoice> {
    ids.iter()
        .map(|id| RawVoice {
            id: Some((*id).to_owned()),
            ..RawVoice::default()
        })
        .collect()
}

async fn dispatch_key(state: &AppState, channel: &str, args: Vec<Value>) {
    let mut d = Dispatcher::new();
    crate::ipc::voice_gemini::register(&mut d);
    let envelope = d.dispatch(channel, state.clone(), args).await;
    assert_eq!(envelope["ok"], json!(true), "{channel}");
}

#[tokio::test]
async fn a_slow_fetch_under_a_replaced_key_does_not_overwrite_the_new_keys_list() {
    let state = make_state().await;
    store_secret(&state);
    let gate = Gate {
        reached: Arc::new(Notify::new()),
        release: Arc::new(Notify::new()),
    };
    let (reached, release) = (gate.reached.clone(), gate.release.clone());
    let mut slow = Fake::knowing(&[], &counter());
    slow.catalog = catalog_of(&["Aoede"]);
    slow.gate = Some(gate);
    let mut fresh = Fake::knowing(&[], &counter());
    fresh.catalog = catalog_of(&["Kore", "Zephyr"]);
    let built = counter();

    let fetch_under_old_key = list_voices_with(&state, factory(slow, &built));
    let replace_key_then_fetch = async {
        reached.notified().await;
        dispatch_key(
            &state,
            "voice.gemini.setKey",
            vec![json!({ "key": REPLACEMENT_KEY })],
        )
        .await;
        list_voices_with(&state, factory(fresh, &built))
            .await
            .unwrap();
        release.notify_one();
    };
    let (slow_result, ()) = tokio::join!(fetch_under_old_key, replace_key_then_fetch);

    slow_result.unwrap();
    assert_eq!(
        state.voice.gemini_catalog(),
        Some(vec!["Kore".to_owned(), "Zephyr".to_owned()])
    );
    let accepted = crate::ipc::settings_voice_gemini::set_voice_live_fallback_voice(
        state.clone(),
        vec![json!({ "voice": "Zephyr" })],
    )
    .await
    .unwrap();
    assert_eq!(accepted["voiceLiveFallbackVoice"], json!("Zephyr"));
    let stale = crate::ipc::settings_voice_gemini::set_voice_live_fallback_voice(
        state,
        vec![json!({ "voice": "Aoede" })],
    )
    .await
    .unwrap_err();
    assert_eq!(stale.code, "invalid-argument");
}

#[tokio::test]
async fn saving_or_clearing_the_key_clears_the_held_list() {
    let state = make_state().await;
    store_secret(&state);
    let fetch = |names: &[&str]| {
        let mut fake = Fake::knowing(&[], &counter());
        fake.catalog = catalog_of(names);
        factory(fake, &counter())
    };

    list_voices_with(&state, fetch(&["Kore"])).await.unwrap();
    assert_eq!(state.voice.gemini_catalog(), Some(vec!["Kore".to_owned()]));
    dispatch_key(
        &state,
        "voice.gemini.setKey",
        vec![json!({ "key": REPLACEMENT_KEY })],
    )
    .await;
    assert_eq!(state.voice.gemini_catalog(), None);

    list_voices_with(&state, fetch(&["Puck"])).await.unwrap();
    assert_eq!(state.voice.gemini_catalog(), Some(vec!["Puck".to_owned()]));
    dispatch_key(&state, "voice.gemini.clearKey", vec![json!({})]).await;
    assert_eq!(state.voice.gemini_catalog(), None);
}

#[tokio::test]
async fn every_command_is_registered_and_the_keyless_paths_answer_over_the_envelope() {
    let state = make_state().await;
    let mut d = Dispatcher::new();
    register(&mut d);

    let added = d
        .dispatch(
            "voice.gemini.addCustomVoice",
            state.clone(),
            vec![json!({ "id": "voice_wire", "displayName": "Wire" })],
        )
        .await;
    assert_eq!(added["ok"], json!(true));
    assert_eq!(
        added["value"]["voiceGeminiCustomVoices"][0]["status"],
        json!("notChecked")
    );

    for channel in ["voice.gemini.listVoices", "voice.gemini.checkCustomVoices"] {
        let envelope = d.dispatch(channel, state.clone(), vec![json!({})]).await;
        assert_eq!(
            envelope["error"]["code"],
            json!("gemini_missing_key"),
            "{channel}"
        );
    }
    let removed = d
        .dispatch(
            "voice.gemini.removeCustomVoice",
            state,
            vec![json!({ "id": "voice_wire" })],
        )
        .await;
    assert_eq!(removed["value"]["voiceGeminiCustomVoices"], json!([]));
}

fn refuse_with_detail(_state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async {
        let mut detail = status_reason_fields(&FailureDetail {
            status: Some(503),
            reason: Some("overloaded".to_owned()),
        });
        detail.insert("code".to_owned(), json!("hijacked"));
        detail.insert("message".to_owned(), json!("hijacked"));
        Err(IpcError::new("gemini_error", "Gemini returned an error.").with_detail(detail))
    })
}

#[tokio::test]
async fn the_dispatcher_envelope_carries_the_detail_without_letting_it_replace_code_or_message() {
    let state = make_state().await;
    let mut d = Dispatcher::new();
    // A const, not a literal: the parity check reads literal registrations as real channels.
    const CHANNEL: &str = "test.refuse";
    d.register(CHANNEL, refuse_with_detail);

    let envelope = d.dispatch(CHANNEL, state, vec![]).await;

    assert_eq!(envelope["ok"], json!(false));
    assert_eq!(envelope["error"]["status"], json!(503));
    assert_eq!(envelope["error"]["reason"], json!("overloaded"));
    assert_eq!(envelope["error"]["code"], json!("gemini_error"));
    assert_eq!(
        envelope["error"]["message"],
        json!("Gemini returned an error.")
    );
}
