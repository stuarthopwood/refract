use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::model_dir;
use crate::voice::test_support::{put_model, put_tts_model, settle, Fakes, TEST_API_KEY};
use crate::voice::{reference_clip_path, tts_model_dir};
use serde_json::json;
use std::sync::atomic::Ordering;
use std::sync::Mutex as StdMutex;
use tokio::sync::Mutex as AsyncMutex;

async fn make_state(fakes: &Fakes) -> AppState {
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
        voice: fakes.service(dir.clone()),
        key_store: crate::voice::test_support::memory_keys(),
        data_dir: dir,
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

async fn enable_voice(state: &AppState) {
    state
        .settings
        .lock()
        .await
        .set_voice_input_enabled(true)
        .await
        .expect("save settings");
}

#[tokio::test]
async fn get_status_reads_the_disk_without_spawning_the_sidecar() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;

    let status = get_status(state.clone(), vec![]).await.expect("status");
    put_model(&state.data_dir);
    let ready = get_status(state, vec![]).await.expect("status");

    assert_eq!(status["model"], json!("missing"));
    assert_eq!(status["recording"], Value::Null);
    assert_eq!(ready["model"], json!("ready"));
    assert_eq!(ready["downloadedBytes"], ready["totalBytes"]);
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_size_mismatch_reports_corrupt() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    put_model(&state.data_dir);
    std::fs::write(model_dir(&state.data_dir).join("a.bin"), b"too long for it").unwrap();

    let status = get_status(state, vec![]).await.expect("status");

    assert_eq!(status["model"], json!("corrupt"));
}

#[tokio::test]
async fn start_recording_rejects_a_missing_or_empty_session_id() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    enable_voice(&state).await;
    put_model(&state.data_dir);

    for args in [vec![], vec![json!({})], vec![json!({ "sessionId": "" })]] {
        let err = start_recording(state.clone(), args)
            .await
            .expect_err("rejected");
        assert_eq!(err.code, "invalid-argument");
    }
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn start_recording_follows_the_voice_input_setting_and_the_model() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let args = || vec![json!({ "sessionId": "s1" })];

    let off = start_recording(state.clone(), args()).await.unwrap_err();
    enable_voice(&state).await;
    let no_model = start_recording(state.clone(), args()).await.unwrap_err();
    put_model(&state.data_dir);
    start_recording(state.clone(), args())
        .await
        .expect("accepted");
    settle().await;
    let status = get_status(state, vec![]).await.unwrap();

    assert_eq!(off.code, "voice-disabled");
    assert_eq!(no_model.code, "model_missing");
    assert_eq!(status["recording"]["sessionId"], json!("s1"));
    assert_eq!(status["recording"]["phase"], json!("listening"));
}

async fn choose_dictation(state: &AppState, provider: crate::voice::gemini::VoiceProvider) {
    state
        .settings
        .lock()
        .await
        .set_voice_provider(crate::voice::gemini::VoiceMode::Dictation, Some(provider))
        .await
        .expect("save provider");
}

#[tokio::test]
async fn a_gemini_start_with_a_broken_credential_store_surfaces_the_key_error_not_model_missing() {
    let fakes = Fakes::default();
    let state = AppState {
        key_store: crate::voice::test_support::broken_keys(),
        ..make_state(&fakes).await
    };
    enable_voice(&state).await;
    choose_dictation(&state, crate::voice::gemini::VoiceProvider::Gemini).await;

    let err = start_recording(state, vec![json!({ "sessionId": "s1" })])
        .await
        .unwrap_err();

    assert_eq!(err.code, crate::voice::gemini::GeminiError::KeyStore.code());
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_gemini_start_without_a_key_is_a_missing_key_error_not_model_missing() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    enable_voice(&state).await;
    choose_dictation(&state, crate::voice::gemini::VoiceProvider::Gemini).await;

    let err = start_recording(state, vec![json!({ "sessionId": "s1" })])
        .await
        .unwrap_err();

    assert_eq!(
        err.code,
        crate::voice::gemini::GeminiError::MissingKey.code()
    );
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_local_choice_or_local_once_with_a_key_and_no_model_still_asks_for_the_model() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let key = crate::voice::gemini::ApiKey::new(TEST_API_KEY).unwrap();
    state.key_store.set(&key).unwrap();
    enable_voice(&state).await;

    choose_dictation(&state, crate::voice::gemini::VoiceProvider::Local).await;
    let saved_local = start_recording(state.clone(), vec![json!({ "sessionId": "s1" })])
        .await
        .unwrap_err();
    choose_dictation(&state, crate::voice::gemini::VoiceProvider::Gemini).await;
    let once = start_recording(state, vec![json!({ "sessionId": "s1", "localOnce": true })])
        .await
        .unwrap_err();

    assert_eq!(saved_local.code, "model_missing");
    assert_eq!(once.code, "model_missing");
    // Refused before any sidecar was launched, so no probe wait is reachable.
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
}

/// A start with a saved key and no local model; `saved` is the Dictation choice (`None` = unset).
async fn start_with_key_and_no_model(
    saved: Option<crate::voice::gemini::VoiceProvider>,
) -> (Fakes, Value) {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let key = crate::voice::gemini::ApiKey::new(TEST_API_KEY).unwrap();
    state.key_store.set(&key).unwrap();
    enable_voice(&state).await;
    if let Some(provider) = saved {
        choose_dictation(&state, provider).await;
    }
    // The fake sidecar never answers the version probe, so its 5 s wait runs on the paused clock.
    tokio::time::pause();

    start_recording(state.clone(), vec![json!({ "sessionId": "s1" })])
        .await
        .expect("a Gemini start needs no local model");
    settle().await;
    let status = get_status(state, vec![]).await.unwrap();
    (fakes, status)
}

#[tokio::test]
async fn a_gemini_choice_with_a_key_starts_without_the_local_model() {
    let (fakes, status) =
        start_with_key_and_no_model(Some(crate::voice::gemini::VoiceProvider::Gemini)).await;

    assert_eq!(status["model"], json!("missing"));
    assert_eq!(status["recording"]["sessionId"], json!("s1"));
    // One capture-only sidecar; no model download.
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 1);
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn an_unset_provider_with_a_key_starts_without_the_local_model() {
    let (fakes, status) = start_with_key_and_no_model(None).await;

    assert_eq!(status["model"], json!("missing"));
    assert_eq!(status["recording"]["sessionId"], json!("s1"));
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 1);
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn remove_model_deletes_only_the_voice_model_folder() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    put_model(&state.data_dir);
    let neighbour = state.data_dir.join("voice").join("keep.txt");
    let elsewhere = state.data_dir.join("settings-marker.json");
    std::fs::write(&neighbour, "x").unwrap();
    let licence = model_dir(&state.data_dir).join("LICENSE");
    let notice = model_dir(&state.data_dir).join("NOTICE");
    std::fs::write(&licence, "licence").unwrap();
    std::fs::write(&notice, "notice").unwrap();
    std::fs::write(&elsewhere, "{}").unwrap();

    let status = remove_model(state.clone(), vec![]).await.expect("removed");

    assert_eq!(status["model"], json!("missing"));
    assert!(!model_dir(&state.data_dir).exists());
    assert!(!licence.exists() && !notice.exists());
    assert!(neighbour.exists());
    assert!(elsewhere.exists());
}

#[tokio::test]
async fn remove_model_refuses_while_recording() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    enable_voice(&state).await;
    put_model(&state.data_dir);
    start_recording(state.clone(), vec![json!({ "sessionId": "s1" })])
        .await
        .unwrap();
    settle().await;

    let err = remove_model(state.clone(), vec![]).await.unwrap_err();

    assert_eq!(err.code, "recording-active");
    assert!(model_dir(&state.data_dir).exists());
}

#[tokio::test]
async fn a_second_download_joins_the_running_one() {
    let fakes = Fakes::default();
    fakes.hold_downloads();
    let state = make_state(&fakes).await;
    let first = tokio::spawn(download(state.clone(), vec![]));
    settle().await;
    let second = tokio::spawn(download(state.clone(), vec![]));
    settle().await;

    let during = get_status(state.clone(), vec![]).await.unwrap();
    fakes.release_downloads();
    let first = first.await.unwrap().expect("first finished");
    let second = second.await.unwrap().expect("second finished");

    assert_eq!(during["model"], json!("downloading"));
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 1);
    assert_eq!(first["model"], json!("ready"));
    assert_eq!(second["model"], json!("ready"));
}

#[tokio::test]
async fn cancel_download_ends_every_waiter_with_cancelled() {
    let fakes = Fakes::default();
    fakes.hold_downloads();
    let state = make_state(&fakes).await;
    let first = tokio::spawn(download(state.clone(), vec![]));
    let second = tokio::spawn(download(state.clone(), vec![]));
    settle().await;

    let cancelled = cancel_download(state.clone(), vec![]).await.unwrap();
    let first = first.await.unwrap().unwrap_err();
    let second = second.await.unwrap().unwrap_err();
    let after = get_status(state, vec![]).await.unwrap();

    assert_eq!(cancelled, Value::Null);
    assert_eq!(first.code, "cancelled");
    assert_eq!(second.code, "cancelled");
    assert_eq!(after["model"], json!("missing"));
}

/// The text-to-speech model, a reply-voice clip and the toggle are all in place, so only the
/// request under test decides whether a sentence is spoken.
async fn ready_to_speak(state: &AppState) -> std::path::PathBuf {
    put_tts_model(&state.data_dir);
    let clip = reference_clip_path(&state.data_dir);
    std::fs::create_dir_all(clip.parent().unwrap()).unwrap();
    std::fs::write(&clip, b"RIFF").unwrap();
    let mut settings = state.settings.lock().await;
    settings
        .set_voice_reply_clip(Some("mine.wav".to_owned()))
        .await
        .expect("save clip");
    settings
        .set_voice_replies_enabled(true)
        .await
        .expect("save toggle");
    clip
}

fn sentence(session: &str, reply: &str, index: u32, text: &str) -> Vec<Value> {
    vec![json!({ "sessionId": session, "replyId": reply, "index": index, "text": text })]
}

fn events_named(fakes: &Fakes, name: &str) -> Vec<Value> {
    fakes
        .events
        .lock()
        .unwrap()
        .iter()
        .filter(|(event, _)| *event == name)
        .map(|(_, payload)| payload.clone())
        .collect()
}

async fn replies_enabled(state: &AppState) -> bool {
    state.settings.lock().await.get().voice.replies_enabled
}

#[tokio::test]
async fn speak_plays_a_personal_agent_sentence() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;

    let queued = speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .expect("queued");
    settle().await;

    assert_eq!(queued, Value::Null);
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 1);
    let speaking = events_named(&fakes, "voice:speakState");
    assert!(speaking.contains(&json!({
        "sessionId": "personal",
        "replyId": "r1",
        "state": "speaking",
    })));
    assert!(events_named(&fakes, "voice:speakError").is_empty());
    let status = get_status(state.clone(), vec![]).await.unwrap();
    assert_eq!(status["tts"]["speaking"]["replyId"], json!("r1"));
}

#[tokio::test]
async fn a_refused_sentence_is_only_an_error_reply() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;

    let project = speak(state.clone(), sentence("project", "r1", 0, "Hi."))
        .await
        .unwrap_err();
    state
        .settings
        .lock()
        .await
        .set_voice_replies_enabled(false)
        .await
        .unwrap();
    let off = speak(state.clone(), sentence("personal", "r1", 0, "Hi."))
        .await
        .unwrap_err();
    settle().await;

    assert_eq!(project.code, "not-personal-agent");
    assert_eq!(off.code, "replies-disabled");
    assert!(events_named(&fakes, "voice:speakError").is_empty());
    assert!(events_named(&fakes, "voice:speakState").is_empty());
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn speak_rejects_a_malformed_sentence() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;
    let too_long = "a".repeat(601);
    let bad = [
        vec![],
        sentence("", "r1", 0, "Hi."),
        sentence("personal", "", 0, "Hi."),
        sentence("personal", "r1", 0, ""),
        sentence("personal", "r1", 0, &too_long),
        vec![json!({ "sessionId": "personal", "replyId": "r1", "index": -1, "text": "Hi." })],
        vec![
            json!({ "sessionId": "personal", "replyId": "r1", "index": 4_294_967_296u64, "text": "Hi." }),
        ],
    ];
    for args in bad {
        let err = speak(state.clone(), args).await.unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
    assert!(events_named(&fakes, "voice:speakError").is_empty());
}

#[tokio::test]
async fn stop_speaking_silences_the_reply() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;
    speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .unwrap();
    settle().await;

    let stopped = stop_speaking(state.clone(), vec![]).await.expect("stopped");
    let again = stop_speaking(state.clone(), vec![])
        .await
        .expect("idempotent");
    settle().await;

    assert_eq!(stopped, Value::Null);
    assert_eq!(again, Value::Null);
    let status = get_status(state.clone(), vec![]).await.unwrap();
    assert_eq!(status["tts"]["speaking"], Value::Null);
    assert!(events_named(&fakes, "voice:speakError").is_empty());
}

fn stop_reply_args(reply_id: &str) -> Vec<Value> {
    vec![json!({ "replyId": reply_id })]
}

#[tokio::test]
async fn a_stop_for_a_reply_that_has_not_started_means_it_is_never_spoken() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;

    let stopped = stop_speaking(state.clone(), stop_reply_args("r1"))
        .await
        .expect("stopped");
    let late = speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .expect("a stopped reply's sentence is dropped, not refused");
    settle().await;

    assert_eq!(stopped, Value::Null);
    assert_eq!(late, Value::Null);
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
    assert!(events_named(&fakes, "voice:speakState").is_empty());
    assert!(events_named(&fakes, "voice:speakError").is_empty());
}

#[tokio::test]
async fn a_stop_for_another_reply_leaves_the_speaking_reply_alone() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;
    speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .unwrap();
    settle().await;

    stop_speaking(state.clone(), stop_reply_args("sample"))
        .await
        .expect("stopped");
    settle().await;
    speak(state.clone(), sentence("personal", "r1", 1, "Still here."))
        .await
        .unwrap();
    settle().await;

    let status = get_status(state.clone(), vec![]).await.unwrap();
    assert_eq!(status["tts"]["speaking"]["replyId"], json!("r1"));
    assert!(events_named(&fakes, "voice:speakError").is_empty());
}

#[tokio::test]
async fn a_stop_for_the_speaking_reply_silences_it() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;
    speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .unwrap();
    settle().await;

    stop_speaking(state.clone(), stop_reply_args("r1"))
        .await
        .expect("stopped");
    settle().await;

    let status = get_status(state.clone(), vec![]).await.unwrap();
    assert_eq!(status["tts"]["speaking"], Value::Null);
    assert!(events_named(&fakes, "voice:speakError").is_empty());
}

#[tokio::test]
async fn a_stop_without_a_reply_id_still_silences_everything() {
    for args in [vec![json!({})], vec![json!({ "replyId": null })]] {
        let fakes = Fakes::default();
        let state = make_state(&fakes).await;
        ready_to_speak(&state).await;
        speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
            .await
            .unwrap();
        settle().await;

        stop_speaking(state.clone(), args).await.expect("stopped");
        settle().await;

        let status = get_status(state.clone(), vec![]).await.unwrap();
        assert_eq!(status["tts"]["speaking"], Value::Null);
    }
}

#[tokio::test]
async fn a_stop_with_a_malformed_reply_id_is_rejected() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;

    for bad in [json!(""), json!(7), json!(["r1"])] {
        let err = stop_speaking(state.clone(), vec![json!({ "replyId": bad })])
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn the_next_state_row_after_speech_ends_reports_not_speaking() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;
    enable_voice(&state).await;
    put_model(&state.data_dir);
    speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .unwrap();
    settle().await;
    let during = get_status(state.clone(), vec![]).await.unwrap();
    assert_eq!(during["tts"]["speaking"]["replyId"], json!("r1"));
    stop_speaking(state.clone(), vec![]).await.unwrap();
    settle().await;
    // A recording's state row is built from the cached view, not a fresh status read.
    start_recording(state.clone(), vec![json!({ "sessionId": "s1" })])
        .await
        .unwrap();
    settle().await;
    let rows = events_named(&fakes, "voice:state");
    let last = rows.last().expect("a voice:state row");
    assert_eq!(last["recording"]["phase"], json!("listening"));
    assert_eq!(last["tts"]["speaking"], Value::Null);
}

#[tokio::test]
async fn removing_the_tts_model_while_speaking_stops_the_speech_and_turns_replies_off() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    ready_to_speak(&state).await;
    speak(state.clone(), sentence("personal", "r1", 0, "Hello there."))
        .await
        .unwrap();
    settle().await;
    let tts = || vec![json!({ "model": "tts" })];
    let status = remove_model(state.clone(), tts()).await.expect("removed");
    settle().await;
    assert_eq!(status["tts"]["model"], json!("missing"));
    assert_eq!(status["tts"]["speaking"], Value::Null);
    let states = events_named(&fakes, "voice:speakState");
    assert_eq!(states.last().unwrap()["state"], json!("idle"));
    assert!(!replies_enabled(&state).await);
    assert!(!tts_model_dir(&state.data_dir).exists());
}

#[tokio::test]
async fn removing_the_reply_clip_keeps_replies_on_for_the_default_voice() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let clip = ready_to_speak(&state).await;
    let before = get_status(state.clone(), vec![]).await.unwrap();

    let tts = remove_reply_clip(state.clone(), vec![])
        .await
        .expect("removed");
    let again = remove_reply_clip(state.clone(), vec![])
        .await
        .expect("idempotent");

    assert_eq!(before["tts"]["clip"]["name"], json!("mine.wav"));
    assert_eq!(tts["clip"], Value::Null);
    assert_eq!(tts["model"], json!("ready"));
    assert_eq!(again["clip"], Value::Null);
    assert!(!clip.exists());
    assert!(tts_model_dir(&state.data_dir).exists());
    let settings = state.settings.lock().await.get();
    assert!(settings.voice.replies_enabled);
    assert_eq!(settings.voice.reply_clip, None);
}

#[tokio::test]
async fn picking_a_clip_without_a_window_changes_nothing() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let clip = ready_to_speak(&state).await;

    let err = pick_reply_clip(state.clone(), vec![]).await.unwrap_err();

    assert_eq!(err.code, "internal");
    assert!(clip.exists());
    let settings = state.settings.lock().await.get();
    assert_eq!(settings.voice.reply_clip.as_deref(), Some("mine.wav"));
    assert!(settings.voice.replies_enabled);
}

#[tokio::test]
async fn removing_the_tts_model_turns_replies_off_and_keeps_the_clip() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let clip = ready_to_speak(&state).await;
    put_model(&state.data_dir);
    let tts = || vec![json!({ "model": "tts" })];

    let status = remove_model(state.clone(), tts()).await.expect("removed");
    let again = remove_model(state.clone(), tts())
        .await
        .expect("idempotent");

    assert_eq!(status["tts"]["model"], json!("missing"));
    assert_eq!(status["model"], json!("ready"));
    assert_eq!(again["tts"]["model"], json!("missing"));
    assert!(!tts_model_dir(&state.data_dir).exists());
    assert!(model_dir(&state.data_dir).exists());
    assert!(clip.exists());
    assert!(!replies_enabled(&state).await);
    let settings = state.settings.lock().await.get();
    assert_eq!(settings.voice.reply_clip.as_deref(), Some("mine.wav"));
}

#[tokio::test]
async fn the_model_argument_routes_download_and_cancel() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;

    let tts = download(state.clone(), vec![json!({ "model": "tts" })])
        .await
        .expect("tts downloaded");
    let stt = download(state.clone(), vec![json!({ "model": null })])
        .await
        .expect("stt downloaded");
    let cancelled = cancel_download(state.clone(), vec![json!({ "model": "tts" })])
        .await
        .expect("nothing to cancel");

    assert_eq!(tts["tts"]["model"], json!("ready"));
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 1);
    assert_eq!(fakes.tts_downloads.load(Ordering::SeqCst), 1);
    assert_eq!(stt["model"], json!("ready"));
    assert_eq!(cancelled, Value::Null);
}

#[tokio::test]
async fn an_unknown_model_is_an_invalid_argument() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    let args = || vec![json!({ "model": "both" })];

    let errors = [
        download(state.clone(), args()).await.unwrap_err(),
        cancel_download(state.clone(), args()).await.unwrap_err(),
        remove_model(state.clone(), args()).await.unwrap_err(),
    ];

    for err in errors {
        assert_eq!(err.code, "invalid-argument");
    }
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 0);
    assert_eq!(fakes.tts_downloads.load(Ordering::SeqCst), 0);
}
