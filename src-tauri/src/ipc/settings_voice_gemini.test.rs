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

fn set_catalog(state: &AppState, names: Vec<String>) {
    state
        .voice
        .set_gemini_catalog_if(state.voice.catalog_generation(), names);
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

async fn set_main(state: &AppState, voice: &str) -> Result<Value, IpcError> {
    set_voice_live_voice(state.clone(), vec![json!({ "voice": voice })]).await
}

async fn set_fallback(state: &AppState, voice: &str) -> Result<Value, IpcError> {
    set_voice_live_fallback_voice(state.clone(), vec![json!({ "voice": voice })]).await
}

async fn store_custom(state: &AppState, id: &str) {
    let voice = crate::store::settings::voice::CustomVoice {
        id: id.to_owned(),
        display_name: "Mine".to_owned(),
        status: crate::store::settings::voice::CustomVoiceStatus::NotChecked,
    };
    state
        .settings
        .lock()
        .await
        .add_custom_voice(voice)
        .await
        .unwrap();
}

#[tokio::test]
async fn the_main_voice_accepts_a_prebuilt_name_or_a_stored_custom_id_and_refuses_the_rest() {
    let state = make_state().await;
    store_custom(&state, "voice_mine").await;

    let ok = set_main(&state, "Puck").await.unwrap();
    assert_eq!(ok["voiceLiveVoice"], json!("Puck"));
    let on_disk: serde_json::Value = serde_json::from_str(&disk(&state).await).unwrap();
    assert_eq!(on_disk["voiceLiveVoice"], json!("Puck"));
    let custom = set_main(&state, "voice_mine").await.unwrap();
    assert_eq!(custom["voiceLiveVoice"], json!("voice_mine"));

    for bad in [
        json!("voice_unsaved"),
        json!("voicekey_x"),
        json!("a b"),
        json!(""),
        json!(3),
        json!(null),
    ] {
        let err = set_voice_live_voice(state.clone(), vec![json!({ "voice": bad })])
            .await
            .expect_err(&bad.to_string());
        assert_eq!(err.code, "invalid-argument", "{bad}");
    }
    assert_eq!(saved(&state).await.live_voice, "voice_mine");
}

#[test]
fn a_refused_main_voice_stays_unchanged_and_the_log_names_the_reason_not_the_value() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut outcome = None;
    let lines = crate::store::settings::log_capture::capture(|| {
        outcome = Some(runtime.block_on(async {
            let state = make_state().await;
            set_main(&state, "Puck").await.unwrap();
            let err = set_main(&state, "voicekey_x").await.expect_err("voice key");
            let unsaved = set_main(&state, "voice_x").await.expect_err("unsaved");
            (err.code, unsaved.code, saved(&state).await.live_voice)
        }));
    });

    let (key_code, unsaved_code, kept) = outcome.unwrap();
    assert_eq!(key_code, "invalid-argument");
    assert_eq!(unsaved_code, "invalid-argument");
    assert_eq!(kept, "Puck");
    assert!(
        lines.iter().any(|line| line.contains("cannot be a voice")),
        "{lines:?}"
    );
    assert!(
        lines.iter().all(|line| !line.contains("voicekey_x")),
        "{lines:?}"
    );
}

#[tokio::test]
async fn the_fallback_setter_accepts_only_a_stock_name_in_the_fetched_list() {
    let state = make_state().await;
    set_catalog(&state, vec!["Kore".to_owned(), "Puck".to_owned()]);

    let ok = set_fallback(&state, "Puck").await.unwrap();
    assert_eq!(ok["voiceLiveFallbackVoice"], json!("Puck"));
    let on_disk: serde_json::Value = serde_json::from_str(&disk(&state).await).unwrap();
    assert_eq!(on_disk["voiceLiveFallbackVoice"], json!("Puck"));

    let unlisted = set_fallback(&state, "Bogus").await.expect_err("not listed");
    assert_eq!(unlisted.code, "invalid-argument");
    for custom in ["voicekey_x", "voice_x"] {
        let err = set_fallback(&state, custom).await.expect_err(custom);
        assert_eq!(err.code, "gemini_voice_rejected", "{custom}");
        assert!(!err.message.contains(custom), "{}", err.message);
    }
    assert_eq!(saved(&state).await.live_fallback_voice, "Puck");
}

#[tokio::test]
async fn with_no_list_loaded_the_fallback_setter_accepts_orus_and_refuses_kore() {
    let state = make_state().await;

    let ok = set_fallback(&state, "Orus").await.unwrap();
    assert_eq!(ok["voiceLiveFallbackVoice"], json!("Orus"));
    let err = set_fallback(&state, "Kore").await.expect_err("no list yet");
    assert_eq!(err.code, "gemini_voice_list_not_loaded");
    assert_eq!(saved(&state).await.live_fallback_voice, "Orus");
}

#[tokio::test]
async fn a_mixed_catalog_lets_a_custom_voice_be_the_main_voice_but_never_the_live_fallback() {
    let state = make_state().await;
    store_custom(&state, "voice_mine").await;
    set_catalog(&state, vec!["Kore".to_owned(), "voice_mine".to_owned()]);

    let main = set_main(&state, "voice_mine").await.unwrap();
    assert_eq!(main["voiceLiveVoice"], json!("voice_mine"));
    let err = set_fallback(&state, "voice_mine")
        .await
        .expect_err("custom id as fallback");
    assert_eq!(err.code, "gemini_voice_rejected");
    assert_eq!(saved(&state).await.live_fallback_voice, "Orus");
    let stock = set_fallback(&state, "Kore").await.unwrap();
    assert_eq!(stock["voiceLiveFallbackVoice"], json!("Kore"));
}
