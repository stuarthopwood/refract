use std::sync::atomic::Ordering;
use std::time::Duration;

use serde_json::json;

use super::*;
use crate::events;
use crate::voice::manager::MIN_RECORDING;
use crate::voice::test_support::{put_model, settle, Fakes, TRANSCRIPT};

fn scratch() -> PathBuf {
    let dir = crate::test_scratch::path(format!("voice-service-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test]
async fn progress_names_the_file_the_cumulative_bytes_fall_in() {
    let fakes = Fakes::default();
    fakes.report_bytes(4);
    let service = fakes.service(scratch());

    service.download().await.expect("downloaded");

    let first = &fakes.emitted(events::VOICE_DOWNLOAD_PROGRESS)[0];
    assert_eq!(first["file"], json!("sub/b.bin"));
    assert_eq!(first["fileBytes"], json!(1));
    assert_eq!(first["fileTotal"], json!(5));
    assert_eq!(first["downloadedBytes"], json!(4));
    assert_eq!(first["totalBytes"], json!(8));
}

#[tokio::test]
async fn a_failed_download_reports_its_code_and_frees_the_slot() {
    let fakes = Fakes::default();
    fakes.fail_downloads_with("connection reset");
    let service = fakes.service(scratch());

    let err = service.download().await.unwrap_err();
    let status = service.status();

    assert_eq!(err.code, "network");
    assert_eq!(status.model, ModelState::Missing);
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_download_after_a_finished_one_starts_afresh() {
    let fakes = Fakes::default();
    let service = fakes.service(scratch());

    service.download().await.unwrap();
    service.download().await.unwrap();

    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn removing_the_model_cancels_a_running_download_first() {
    let fakes = Fakes::default();
    fakes.hold_downloads();
    let service = fakes.service(scratch());
    let running = tokio::spawn({
        let service = Arc::clone(&service);
        async move { service.download().await }
    });
    settle().await;

    let status = service.remove_model().await.expect("removed");

    assert_eq!(running.await.unwrap().unwrap_err().code, "cancelled");
    assert_eq!(status.model, ModelState::Missing);
}

#[tokio::test]
async fn shutdown_cancels_a_running_download() {
    let fakes = Fakes::default();
    fakes.hold_downloads();
    let service = fakes.service(scratch());
    let running = tokio::spawn({
        let service = Arc::clone(&service);
        async move { service.download().await }
    });
    settle().await;

    service.shutdown();

    assert_eq!(running.await.unwrap().unwrap_err().code, "cancelled");
}

#[tokio::test(start_paused = true)]
async fn a_recording_ends_with_one_transcript_event_naming_its_session() {
    let fakes = Fakes::default();
    let dir = scratch();
    put_model(&dir);
    let service = fakes.service(dir);

    service
        .start_recording("s1".to_owned(), true)
        .await
        .unwrap();
    settle().await;
    tokio::time::advance(MIN_RECORDING + Duration::from_millis(1)).await;
    service.stop_recording().await;
    settle().await;

    let transcripts = fakes.emitted(events::VOICE_TRANSCRIPT);
    assert_eq!(transcripts.len(), 1);
    assert_eq!(transcripts[0]["sessionId"], json!("s1"));
    assert_eq!(transcripts[0]["text"], json!(TRANSCRIPT));
    assert!(service.status().recording.is_none());
}

#[tokio::test(start_paused = true)]
async fn cancelling_a_recording_emits_a_cancelled_outcome() {
    let fakes = Fakes::default();
    let dir = scratch();
    put_model(&dir);
    let service = fakes.service(dir);

    service
        .start_recording("s1".to_owned(), true)
        .await
        .unwrap();
    settle().await;
    service.cancel_recording().await;
    settle().await;

    let outcomes = fakes.emitted(events::VOICE_OUTCOME);
    assert_eq!(outcomes.len(), 1);
    assert_eq!(outcomes[0]["kind"], json!("cancelled"));
    assert!(fakes.emitted(events::VOICE_TRANSCRIPT).is_empty());
}

#[tokio::test]
async fn a_panicking_download_frees_the_slot_so_the_next_one_runs_fresh() {
    let fakes = Fakes::default();
    fakes.panic_next_download();
    let service = fakes.service(scratch());

    let err = service.download().await.unwrap_err();
    let during = service.status().model;
    service.download().await.expect("the retry runs fresh");

    assert_eq!(err.code, "internal");
    assert_eq!(during, ModelState::Missing);
    assert_eq!(fakes.downloads.load(Ordering::SeqCst), 2);
    assert_eq!(service.status().model, ModelState::Ready);
}

#[tokio::test(start_paused = true)]
async fn downloads_and_recordings_are_busy_while_the_model_is_being_removed() {
    let fakes = Fakes::default();
    fakes.hold_downloads();
    let dir = scratch();
    put_model(&dir);
    let service = fakes.service(dir);
    let running = tokio::spawn({
        let service = Arc::clone(&service);
        async move { service.download().await }
    });
    settle().await;
    // One poll takes the removal as far as waiting for the cancelled download to wind down.
    let mut removal = Box::pin(service.remove_model());
    assert!(tokio::time::timeout(Duration::ZERO, &mut removal)
        .await
        .is_err());

    let download = service.download().await.unwrap_err();
    let recording = service
        .start_recording("s1".to_owned(), true)
        .await
        .unwrap_err();
    let second_removal = service.remove_model().await.unwrap_err();
    removal.await.expect("removed");

    assert_eq!(download.code, "busy");
    assert_eq!(recording.code, "busy");
    assert_eq!(second_removal.code, "busy");
    assert_eq!(running.await.unwrap().unwrap_err().code, "cancelled");
    assert_eq!(fakes.spawns.load(Ordering::SeqCst), 0);
    // The state lifts once the removal ends.
    fakes.release_downloads();
    service.download().await.expect("downloads work again");
}

#[tokio::test(start_paused = true)]
async fn shutdown_during_a_recording_kills_the_sidecar_and_clears_the_recording() {
    let fakes = Fakes::default();
    let dir = scratch();
    put_model(&dir);
    let service = fakes.service(dir);
    service
        .start_recording("s1".to_owned(), true)
        .await
        .unwrap();
    settle().await;
    assert!(service.status().recording.is_some());
    assert_eq!(fakes.guards_dropped.load(Ordering::SeqCst), 0);

    service.shutdown();

    assert_eq!(fakes.guards_dropped.load(Ordering::SeqCst), 1);
    assert!(service.status().recording.is_none());
}
