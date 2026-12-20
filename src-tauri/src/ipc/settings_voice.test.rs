use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::gemini::{ApiKey, VoiceProvider};
use serde_json::json;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

async fn make_state() -> AppState {
    let dir = crate::test_scratch::path(format!("refract-voice-ipc-{}", uuid::Uuid::new_v4()));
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
        key_store: crate::voice::test_support::memory_keys(),
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

fn put_key(state: &AppState) {
    let key = ApiKey::new(crate::voice::test_support::TEST_API_KEY).unwrap();
    state.key_store.set(&key).unwrap();
}

async fn choose(state: &AppState, mode: VoiceMode, provider: Option<VoiceProvider>) {
    state
        .settings
        .lock()
        .await
        .set_voice_provider(mode, provider)
        .await
        .unwrap();
}

fn small_manifest() -> Manifest {
    Manifest::parse(&format!(
        r#"{{"version":1,"baseUrl":"https://example.test","files":[{{"path":"a.bin","bytes":3,"sha256":"{}"}}]}}"#,
        "0".repeat(64)
    ))
    .unwrap()
}

#[tokio::test]
async fn a_chord_is_stored_and_returned_under_voice_push_to_talk_key() {
    let state = make_state().await;
    let result = set_voice_push_to_talk_key(
        state.clone(),
        vec![json!({ "chord": "Ctrl+Alt+Shift+Meta+KeyD" })],
    )
    .await
    .expect("the longest chord is valid");
    assert_eq!(
        result["voicePushToTalkKey"],
        json!("Ctrl+Alt+Shift+Meta+KeyD")
    );
    assert_eq!(
        state.settings.lock().await.get().voice.push_to_talk_key,
        "Ctrl+Alt+Shift+Meta+KeyD"
    );
}

#[tokio::test]
async fn each_rejected_chord_is_invalid_argument_and_leaves_the_chord_alone() {
    let bad = [
        "Space",
        "Escape",
        "Ctrl+Escape",
        "Ctrl+Enter",
        "Ctrl+Tab",
        "",
        "Ctrl+",
        "Shift+Ctrl+Space",
        "Ctrl+Ctrl+Space",
        "Hyper+Space",
        "Ctrl+Shift",
        "Ctrl+ShiftLeft",
        "Ctrl+Space+KeyD",
        "Ctrl+ Space",
    ];
    for chord in bad {
        let state = make_state().await;
        let err = set_voice_push_to_talk_key(state.clone(), vec![json!({ "chord": chord })])
            .await
            .expect_err(chord);
        assert_eq!(err.code, "invalid-argument", "{chord:?}");
        assert_eq!(
            state.settings.lock().await.get().voice.push_to_talk_key,
            "Ctrl+Shift+Space",
            "{chord:?}"
        );
    }
}

#[tokio::test]
async fn a_missing_or_wrong_typed_payload_is_invalid_argument() {
    for args in [
        vec![],
        vec![json!({})],
        vec![json!({ "chord": 3 })],
        vec![json!("Ctrl+KeyD")],
    ] {
        let state = make_state().await;
        let err = set_voice_push_to_talk_key(state, args.clone())
            .await
            .expect_err("rejected");
        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
    for args in [vec![], vec![json!({ "enabled": "yes" })], vec![json!(true)]] {
        let state = make_state().await;
        let err = set_voice_send_on_release(state.clone(), args.clone())
            .await
            .expect_err("rejected");
        assert_eq!(err.code, "invalid-argument", "{args:?}");
        let err = set_voice_input_enabled(state, args.clone())
            .await
            .expect_err("rejected");
        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
}

#[tokio::test]
async fn enabling_without_a_model_is_model_missing_and_stays_off() {
    let state = make_state().await;
    let err = set_voice_input_enabled(state.clone(), vec![json!({ "enabled": true })])
        .await
        .expect_err("no model on disk");
    assert_eq!(err.code, "model_missing");
    assert!(!state.settings.lock().await.get().voice.input_enabled);
}

#[tokio::test]
async fn disabling_needs_no_model() {
    let state = make_state().await;
    let result = set_voice_input_enabled(state.clone(), vec![json!({ "enabled": false })])
        .await
        .expect("off is always allowed");
    assert_eq!(result["voiceInputEnabled"], json!(false));
}

#[tokio::test]
async fn send_on_release_is_stored_and_returned() {
    let state = make_state().await;
    let result = set_voice_send_on_release(state.clone(), vec![json!({ "enabled": true })])
        .await
        .expect("a boolean is accepted");
    assert_eq!(result["voiceSendOnRelease"], json!(true));
    assert!(state.settings.lock().await.get().voice.send_on_release);
}

async fn enable_input(state: &AppState, manifest: &Manifest) -> Result<Value, IpcError> {
    set_input(state.clone(), vec![json!({ "enabled": true })], manifest).await
}

#[tokio::test]
async fn the_local_model_gate_opens_only_when_every_file_is_on_disk_at_full_size() {
    let state = make_state().await;
    let manifest = small_manifest();
    let dir = model_dir(&state.data_dir);
    std::fs::create_dir_all(&dir).unwrap();
    assert_eq!(
        enable_input(&state, &manifest).await.unwrap_err().code,
        "model_missing"
    );

    std::fs::write(dir.join("a.bin"), b"ab").unwrap();
    assert_eq!(
        enable_input(&state, &manifest).await.unwrap_err().code,
        "model_missing"
    );

    std::fs::write(dir.join("a.bin"), b"abc").unwrap();
    assert!(enable_input(&state, &manifest).await.is_ok());
}

#[tokio::test]
async fn enabling_on_gemini_with_a_key_needs_no_local_model() {
    for saved in [Some(VoiceProvider::Gemini), None] {
        let state = make_state().await;
        put_key(&state);
        choose(&state, VoiceMode::Dictation, saved).await;

        let result = enable_input(&state, &small_manifest())
            .await
            .expect("Gemini transcribes without a model");

        assert_eq!(result["voiceInputEnabled"], json!(true), "{saved:?}");
        assert!(state.settings.lock().await.get().voice.input_enabled);
    }
}

#[tokio::test]
async fn enabling_on_the_local_provider_is_model_missing_even_with_a_key() {
    let state = make_state().await;
    put_key(&state);
    choose(&state, VoiceMode::Dictation, Some(VoiceProvider::Local)).await;

    let err = enable_input(&state, &small_manifest())
        .await
        .expect_err("local needs its model");

    assert_eq!(err.code, "model_missing");
    assert!(!state.settings.lock().await.get().voice.input_enabled);
}

#[tokio::test]
async fn enabling_on_gemini_without_a_key_is_a_missing_key_error_not_a_model_error() {
    let state = make_state().await;
    choose(&state, VoiceMode::Dictation, Some(VoiceProvider::Gemini)).await;

    let err = enable_input(&state, &small_manifest())
        .await
        .expect_err("no key");

    assert_eq!(err.code, GeminiError::MissingKey.code());
    assert!(!state.settings.lock().await.get().voice.input_enabled);
}

#[tokio::test]
async fn a_credential_store_error_with_gemini_chosen_surfaces_the_key_store_error() {
    let state = AppState {
        key_store: crate::voice::test_support::broken_keys(),
        ..make_state().await
    };
    choose(&state, VoiceMode::Dictation, Some(VoiceProvider::Gemini)).await;

    let err = enable_input(&state, &small_manifest())
        .await
        .expect_err("store unreadable");

    assert_eq!(err.code, GeminiError::KeyStore.code());
}

fn small_tts_manifest() -> TtsManifest {
    TtsManifest::parse(&format!(
        r#"{{"version":1,"archive":{{"url":"https://example.test/m.tar.bz2","bytes":9,"sha256":"{0}"}},"folder":"m","files":[{{"path":"a.bin","bytes":3,"sha256":"{0}"}}],"voice":{{"url":"https://example.test/v.wav","bytes":2,"sha256":"{0}"}}}}"#,
        "0".repeat(64)
    ))
    .unwrap()
}

fn put_model(state: &AppState) {
    let dir = tts_model_dir(&state.data_dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("a.bin"), b"abc").unwrap();
    std::fs::write(dir.join("v.wav"), b"vv").unwrap();
}

async fn put_clip(state: &AppState) {
    let clip = crate::voice::reference_clip_path(&state.data_dir);
    std::fs::create_dir_all(clip.parent().unwrap()).unwrap();
    std::fs::write(clip, b"wav").unwrap();
    state
        .settings
        .lock()
        .await
        .set_voice_reply_clip(Some("me.wav".into()))
        .await
        .unwrap();
}

async fn enable(state: &AppState) -> Result<Value, IpcError> {
    set_replies(
        state.clone(),
        vec![json!({ "enabled": true })],
        &small_tts_manifest(),
    )
    .await
}

#[tokio::test]
async fn enabling_replies_without_a_verified_model_is_tts_model_missing() {
    let state = make_state().await;
    put_clip(&state).await;

    let err = enable(&state).await.expect_err("no model");

    assert_eq!(err.code, "tts_model_missing");
    assert!(!state.settings.lock().await.get().voice.replies_enabled);
}

#[tokio::test]
async fn a_short_model_file_is_still_tts_model_missing() {
    let state = make_state().await;
    put_clip(&state).await;
    put_model(&state);
    std::fs::write(tts_model_dir(&state.data_dir).join("a.bin"), b"ab").unwrap();

    assert_eq!(enable(&state).await.unwrap_err().code, "tts_model_missing");
}

#[tokio::test]
async fn enabling_replies_with_a_model_but_no_clip_uses_the_default_voice() {
    let state = make_state().await;
    put_model(&state);

    let result = enable(&state).await.expect("the default voice is enough");

    assert_eq!(result["voiceRepliesEnabled"], json!(true));
    assert!(state.settings.lock().await.get().voice.replies_enabled);
}

#[tokio::test]
async fn a_model_missing_its_default_voice_is_tts_model_missing() {
    let state = make_state().await;
    put_clip(&state).await;
    put_model(&state);
    std::fs::remove_file(tts_model_dir(&state.data_dir).join("v.wav")).unwrap();

    assert_eq!(enable(&state).await.unwrap_err().code, "tts_model_missing");
}

#[tokio::test]
async fn enabling_replies_with_a_model_and_a_clip_succeeds() {
    let state = make_state().await;
    put_model(&state);
    put_clip(&state).await;

    let result = enable(&state).await.expect("both present");

    assert_eq!(result["voiceRepliesEnabled"], json!(true));
    assert!(state.settings.lock().await.get().voice.replies_enabled);
}

#[tokio::test]
async fn switching_replies_off_needs_neither_model_nor_clip() {
    let state = make_state().await;

    let result = set_voice_replies_enabled(state, vec![json!({ "enabled": false })])
        .await
        .expect("off is always allowed");

    assert_eq!(result["voiceRepliesEnabled"], json!(false));
}

#[tokio::test]
async fn replies_on_gemini_with_a_key_need_no_local_voice_model() {
    for saved in [Some(VoiceProvider::Gemini), None] {
        let state = make_state().await;
        put_key(&state);
        choose(&state, VoiceMode::Replies, saved).await;

        let result = enable(&state).await.expect("Gemini speaks without a model");

        assert_eq!(result["voiceRepliesEnabled"], json!(true), "{saved:?}");
        assert!(state.settings.lock().await.get().voice.replies_enabled);
    }
}

#[tokio::test]
async fn replies_on_the_local_provider_still_need_the_voice_model_even_with_a_key() {
    let state = make_state().await;
    put_key(&state);
    choose(&state, VoiceMode::Replies, Some(VoiceProvider::Local)).await;

    let err = enable(&state).await.expect_err("local needs its model");

    assert_eq!(err.code, "tts_model_missing");
    assert!(!state.settings.lock().await.get().voice.replies_enabled);
}

#[tokio::test]
async fn replies_on_gemini_without_a_key_are_a_missing_key_error_not_a_model_error() {
    let state = make_state().await;
    choose(&state, VoiceMode::Replies, Some(VoiceProvider::Gemini)).await;

    let err = enable(&state).await.expect_err("no key");

    assert_eq!(err.code, GeminiError::MissingKey.code());
    assert!(!state.settings.lock().await.get().voice.replies_enabled);
}

#[tokio::test]
async fn a_replies_payload_that_is_not_a_boolean_is_invalid_argument() {
    for args in [vec![], vec![json!({ "enabled": "yes" })], vec![json!(true)]] {
        let state = make_state().await;
        let err = set_voice_replies_enabled(state, args.clone())
            .await
            .expect_err("rejected");
        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
}

#[tokio::test]
async fn the_recording_style_is_stored_and_returned() {
    let state = make_state().await;
    for style in ["hold", "click"] {
        let result = set_voice_recording_style(state.clone(), vec![json!({ "style": style })])
            .await
            .expect("a known style is accepted");
        assert_eq!(result["voiceRecordingStyle"], json!(style));
    }
}

#[tokio::test]
async fn an_unknown_or_wrong_typed_recording_style_is_invalid_argument_and_keeps_the_saved_one() {
    let state = make_state().await;
    set_voice_recording_style(state.clone(), vec![json!({ "style": "hold" })])
        .await
        .unwrap();
    for args in [
        vec![],
        vec![json!({})],
        vec![json!({ "style": "toggle" })],
        vec![json!({ "style": "Hold" })],
        vec![json!({ "style": true })],
        vec![json!("hold")],
    ] {
        let err = set_voice_recording_style(state.clone(), args.clone())
            .await
            .expect_err("rejected");
        assert_eq!(err.code, "invalid-argument", "{args:?}");
        assert_eq!(
            state.settings.lock().await.get().voice.recording_style,
            crate::store::settings::voice::RecordingStyle::Hold,
            "{args:?}"
        );
    }
}
