use super::*;
use crate::voice::gemini::live::audio::PLAY_CHUNK_BYTES;
use crate::voice::gemini::live::session_loop::CLOSE_BUDGET;

fn reply_audio(data: &[u8]) -> Value {
    json!({ "serverContent": { "modelTurn": { "parts": [{ "inlineData": {
        "mimeType": "audio/pcm;rate=24000",
        "data": BASE64.encode(data),
    } }] } } })
}

#[tokio::test]
async fn a_long_block_reaches_the_device_as_ordered_chunks_within_the_cap() {
    let rig = rig(1);
    ready(&rig).await;
    let data: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
    push(&rig.sockets[0], reply_audio(&data));
    settle().await;

    let played = rig.audio.played();
    assert!(played.iter().all(|chunk| chunk.len() <= PLAY_CHUNK_BYTES));
    assert_eq!(played.len(), 4);
    assert_eq!(played.concat(), data);
}

#[tokio::test]
async fn a_failing_device_raises_one_notice_per_turn_and_the_session_keeps_running() {
    let rig = rig(1);
    rig.audio.fail_play();
    ready(&rig).await;
    for _ in 0..3 {
        push(&rig.sockets[0], model_audio(4800, json!({})));
    }
    push(
        &rig.sockets[0],
        json!({ "serverContent": { "turnComplete": true } }),
    );
    settle().await;
    assert_eq!(rig.events.notices(), vec![LiveNoticeKind::PlaybackDropped]);
    assert!(rig.handle.is_active());
    assert!(rig.events.error().is_none());

    push(
        &rig.sockets[0],
        model_audio(4800, json!({ "turnComplete": true })),
    );
    settle().await;
    assert_eq!(
        rig.events.notices(),
        vec![
            LiveNoticeKind::PlaybackDropped,
            LiveNoticeKind::PlaybackDropped
        ]
    );
    assert!(rig.handle.is_active());
    assert_eq!(ended_count(&rig), 0);
}

/// A device that never drains, with the player queue full.
async fn saturate(rig: &Rig) {
    rig.audio.hold_play();
    ready(rig).await;
    for _ in 0..40 {
        push(&rig.sockets[0], model_audio(4800, json!({})));
    }
    settle().await;
    assert_eq!(rig.events.notices(), vec![LiveNoticeKind::PlaybackDropped]);
}

#[tokio::test]
async fn stop_ends_the_session_within_the_budget_while_the_playback_queue_is_full() {
    let rig = rig(1);
    saturate(&rig).await;

    let mut stop = Box::pin(rig.handle.stop());
    tokio::select! {
        () = &mut stop => {}
        () = run_for(&rig, CLOSE_BUDGET) => panic!("stop is blocked behind playback"),
    }
    assert_eq!(ended_count(&rig), 1);
    assert_eq!(rig.audio.stops(), 1);
    assert!(rig.sockets[0].closed_by_client());
}

#[tokio::test]
async fn an_interruption_flushes_playback_without_waiting_for_queue_room() {
    let rig = rig(1);
    saturate(&rig).await;

    push(
        &rig.sockets[0],
        json!({ "serverContent": { "interrupted": true } }),
    );
    settle().await;
    assert_eq!(rig.audio.flushes(), 1);
    assert_eq!(rig.events.phases().last(), Some(&LivePhase::Listening));

    // The reply after the interruption is the only audio the device ever gets.
    push(&rig.sockets[0], reply_audio(&[7u8; 4800]));
    rig.audio.release_play();
    settle().await;
    assert_eq!(rig.audio.played(), vec![vec![7u8; 4800]]);
}
