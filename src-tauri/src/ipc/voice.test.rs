use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::voice::model_dir;
use crate::voice::test_support::{put_model, settle, Fakes};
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
