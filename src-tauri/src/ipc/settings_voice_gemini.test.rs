use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::gemini::key_store::{KeyStore, KeyStoreError};
use crate::voice::gemini::ApiKey;
use serde_json::json;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";

async fn make_state_with(keys: Arc<dyn KeyStore>) -> AppState {
    let dir = crate::test_scratch::path(format!("refract-voice-gemini-{}", uuid::Uuid::new_v4()));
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

fn store_secret(keys: &Arc<dyn KeyStore>) {
    keys.set(&ApiKey::new(SECRET).unwrap()).unwrap();
}

async fn disk(state: &AppState) -> String {
    tokio::fs::read_to_string(state.data_dir.join("settings.json"))
        .await
        .expect("settings.json is written")
}

async fn saved(state: &AppState) -> crate::store::settings::voice::VoiceGeminiSettings {
    state.settings.lock().await.get().voice.gemini.clone()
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

#[tokio::test]
async fn valid_values_persist_to_settings_json_and_are_returned() {
    let state = make_state().await;

    let provider = set_voice_provider(
        state.clone(),
        vec![json!({ "mode": "dictation", "provider": "local" })],
    )
    .await
    .unwrap();
    assert_eq!(provider["voiceDictationProvider"], json!("local"));

    let model = set_voice_model(
        state.clone(),
        vec![json!({ "mode": "live", "model": "gemini-4-live.preview_1" })],
    )
    .await
    .unwrap();
    assert_eq!(model["voiceLiveModel"], json!("gemini-4-live.preview_1"));

    let level = set_voice_thinking_level(state.clone(), vec![json!({ "level": "high" })])
        .await
        .unwrap();
    assert_eq!(level["voiceLiveThinkingLevel"], json!("high"));

    let persona = set_voice_persona(
        state.clone(),
        vec![json!({ "persona": "  Dry and brief.  " })],
    )
    .await
    .unwrap();
    assert_eq!(persona["voicePersona"], json!("Dry and brief."));

    let on_disk: serde_json::Value = serde_json::from_str(&disk(&state).await).unwrap();
    assert_eq!(on_disk["voiceDictationProvider"], json!("local"));
    assert_eq!(on_disk["voiceLiveModel"], json!("gemini-4-live.preview_1"));
    assert_eq!(on_disk["voiceLiveThinkingLevel"], json!("high"));
    assert_eq!(on_disk["voicePersona"], json!("Dry and brief."));
}

#[tokio::test]
async fn null_clears_a_provider_and_a_model_back_to_absent() {
    let state = make_state().await;
    set_voice_provider(
        state.clone(),
        vec![json!({ "mode": "replies", "provider": "local" })],
    )
    .await
    .unwrap();
    set_voice_model(
        state.clone(),
        vec![json!({ "mode": "replies", "model": "m1" })],
    )
    .await
    .unwrap();

    set_voice_provider(
        state.clone(),
        vec![json!({ "mode": "replies", "provider": null })],
    )
    .await
    .unwrap();
    set_voice_model(
        state.clone(),
        vec![json!({ "mode": "replies", "model": null })],
    )
    .await
    .unwrap();

    let on_disk: serde_json::Value = serde_json::from_str(&disk(&state).await).unwrap();
    assert!(on_disk.get("voiceRepliesProvider").is_none());
    assert!(on_disk.get("voiceRepliesModel").is_none());
}

#[tokio::test]
async fn an_invalid_provider_or_mode_is_rejected_and_nothing_is_saved() {
    let bad = [
        json!({ "mode": "live", "provider": "openai" }),
        json!({ "mode": "live", "provider": "Gemini" }),
        json!({ "mode": "live", "provider": 7 }),
        json!({ "mode": "live" }),
        json!({ "mode": "speech", "provider": "local" }),
        json!({ "provider": "local" }),
    ];
    for payload in bad {
        let state = make_state().await;
        let err = set_voice_provider(state.clone(), vec![payload.clone()])
            .await
            .expect_err(&payload.to_string());
        assert_eq!(err.code, "invalid-argument", "{payload}");
        assert_eq!(saved(&state).await.live_provider, None, "{payload}");
    }
    let err = set_voice_provider(make_state().await, vec![])
        .await
        .expect_err("no payload");
    assert_eq!(err.code, "invalid-argument");
}

#[tokio::test]
async fn an_invalid_model_id_is_rejected_and_the_saved_model_is_kept() {
    let state = make_state().await;
    set_voice_model(
        state.clone(),
        vec![json!({ "mode": "dictation", "model": "keeper" })],
    )
    .await
    .unwrap();

    let too_long = "a".repeat(129);
    let bad = [
        json!("models/gemini-4"),
        json!(""),
        json!("has space"),
        json!("semi;colon"),
        json!("../etc"),
        json!(too_long),
        json!(5),
    ];
    for model in bad {
        let err = set_voice_model(
            state.clone(),
            vec![json!({ "mode": "dictation", "model": model })],
        )
        .await
        .expect_err(&model.to_string());
        assert_eq!(err.code, "invalid-argument", "{model}");
    }
    assert_eq!(
        saved(&state).await.dictation_model.as_deref(),
        Some("keeper")
    );

    let longest = "a".repeat(128);
    set_voice_model(
        state.clone(),
        vec![json!({ "mode": "dictation", "model": longest })],
    )
    .await
    .expect("128 characters is the limit");
}

#[tokio::test]
async fn an_unknown_thinking_level_is_rejected_and_the_default_stays() {
    for level in [json!("extreme"), json!("HIGH"), json!(3), json!(null)] {
        let state = make_state().await;
        let err = set_voice_thinking_level(state.clone(), vec![json!({ "level": level })])
            .await
            .expect_err(&level.to_string());
        assert_eq!(err.code, "invalid-argument", "{level}");
        assert_eq!(
            saved(&state).await.live_thinking_level,
            crate::voice::gemini::ThinkingLevel::Minimal
        );
    }
}

#[tokio::test]
async fn an_over_long_nul_or_non_string_persona_is_rejected_and_the_saved_one_is_kept() {
    let state = make_state().await;
    set_voice_persona(state.clone(), vec![json!({ "persona": "keep me" })])
        .await
        .unwrap();

    let too_long = "x".repeat(4001);
    for persona in [json!(too_long), json!("bad\0text"), json!(12), json!(null)] {
        let err = set_voice_persona(state.clone(), vec![json!({ "persona": persona })])
            .await
            .expect_err("rejected persona");
        assert_eq!(err.code, "invalid-argument");
    }
    assert_eq!(saved(&state).await.persona, "keep me");

    let longest = "é".repeat(4000);
    let ok = set_voice_persona(state.clone(), vec![json!({ "persona": longest })])
        .await
        .expect("4000 characters is the limit, counted as characters");
    assert_eq!(ok["voicePersona"], json!("é".repeat(4000)));
    let cleared = set_voice_persona(state.clone(), vec![json!({ "persona": "   " })])
        .await
        .expect("an empty persona is allowed");
    assert_eq!(cleared["voicePersona"], json!(""));
}

#[tokio::test]
async fn choosing_gemini_needs_a_stored_key() {
    let keys = crate::voice::test_support::memory_keys();
    let state = make_state_with(keys.clone()).await;
    let ask = json!({ "mode": "live", "provider": "gemini" });

    let err = set_voice_provider(state.clone(), vec![ask.clone()])
        .await
        .expect_err("no key yet");
    assert_eq!(err.code, "gemini_missing_key");
    assert_eq!(saved(&state).await.live_provider, None);

    let local = set_voice_provider(
        state.clone(),
        vec![json!({ "mode": "live", "provider": "local" })],
    )
    .await;
    assert!(local.is_ok(), "local never needs a key");

    store_secret(&keys);
    let ok = set_voice_provider(state.clone(), vec![ask]).await.unwrap();
    assert_eq!(ok["voiceLiveProvider"], json!("gemini"));
}

#[tokio::test]
async fn an_unreadable_key_store_reports_keystore_unavailable() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    let err = set_voice_provider(
        state.clone(),
        vec![json!({ "mode": "live", "provider": "gemini" })],
    )
    .await
    .expect_err("key store is broken");
    assert_eq!(err.code, "keystore_unavailable");
    assert_eq!(saved(&state).await.live_provider, None);
}

#[tokio::test]
async fn a_saved_provider_is_not_overwritten_when_a_key_appears() {
    let keys = crate::voice::test_support::memory_keys();
    let state = make_state_with(keys.clone()).await;
    set_voice_provider(
        state.clone(),
        vec![json!({ "mode": "live", "provider": "local" })],
    )
    .await
    .unwrap();

    store_secret(&keys);
    set_voice_model(
        state.clone(),
        vec![json!({ "mode": "live", "model": "m1" })],
    )
    .await
    .unwrap();
    set_voice_persona(state.clone(), vec![json!({ "persona": "hi" })])
        .await
        .unwrap();

    let settings = saved(&state).await;
    assert_eq!(
        settings.live_provider,
        Some(crate::voice::gemini::VoiceProvider::Local)
    );
    assert_eq!(settings.dictation_provider, None);
    assert_eq!(settings.replies_provider, None);
    let on_disk: serde_json::Value = serde_json::from_str(&disk(&state).await).unwrap();
    assert_eq!(on_disk["voiceLiveProvider"], json!("local"));
}

#[tokio::test]
async fn the_persona_stays_in_settings_json_and_the_key_never_does() {
    let keys = crate::voice::test_support::memory_keys();
    let state = make_state_with(keys.clone()).await;
    store_secret(&keys);

    let mut responses = vec![
        set_voice_provider(
            state.clone(),
            vec![json!({ "mode": "live", "provider": "gemini" })],
        )
        .await
        .unwrap(),
        set_voice_model(
            state.clone(),
            vec![json!({ "mode": "live", "model": "m1" })],
        )
        .await
        .unwrap(),
        set_voice_thinking_level(state.clone(), vec![json!({ "level": "low" })])
            .await
            .unwrap(),
        set_voice_persona(
            state.clone(),
            vec![json!({ "persona": "A calm narrator." })],
        )
        .await
        .unwrap(),
    ];
    let err = set_voice_persona(state.clone(), vec![json!({ "persona": "bad\0" })])
        .await
        .expect_err("NUL");
    responses.push(json!({ "code": err.code, "message": err.message }));

    let file = disk(&state).await;
    assert!(file.contains("A calm narrator."));
    assert!(!file.contains(SECRET), "settings.json holds the key");
    for response in responses {
        assert!(!response.to_string().contains(SECRET), "{response}");
    }
    let held = keys.get().unwrap().expect("the key is still in the store");
    assert_eq!(held.expose(), SECRET);
    assert!(
        !held.expose().contains("A calm narrator."),
        "the persona is not a credential"
    );
}

#[tokio::test]
async fn a_stock_live_voice_persists_and_a_custom_or_malformed_one_is_refused() {
    let state = make_state().await;
    let ok = set_voice_live_voice(state.clone(), vec![json!({ "voice": "Puck" })])
        .await
        .unwrap();
    assert_eq!(ok["voiceLiveVoice"], json!("Puck"));
    let on_disk: serde_json::Value = serde_json::from_str(&disk(&state).await).unwrap();
    assert_eq!(on_disk["voiceLiveVoice"], json!("Puck"));

    let custom = set_voice_live_voice(
        state.clone(),
        vec![json!({ "voice": "voice_1tonhl8ik79n" })],
    )
    .await
    .expect_err("custom voices are refused");
    assert_eq!(custom.code, "invalid-argument");
    assert!(custom.message.contains("Paid Tier 3"), "{}", custom.message);

    for bad in [
        json!("Nobody"),
        json!(""),
        json!("a b"),
        json!(3),
        json!(null),
    ] {
        let err = set_voice_live_voice(state.clone(), vec![json!({ "voice": bad })])
            .await
            .expect_err(&bad.to_string());
        assert_eq!(err.code, "invalid-argument", "{bad}");
    }
    assert_eq!(saved(&state).await.live_voice, "Puck");
}
