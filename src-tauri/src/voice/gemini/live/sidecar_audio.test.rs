use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::time::Instant;

use super::*;

/// Records every command; the ids it hands out count up from 1, so the connect probe is 1. While
/// held, a write has begun but not finished, like a full pipe; `sent` lists finished writes.
#[derive(Default)]
struct FakePort {
    sent: Mutex<Vec<LiveCommand>>,
    started: Mutex<Vec<LiveCommand>>,
    fail: Mutex<bool>,
    held: Mutex<bool>,
    gate: tokio::sync::Notify,
}

impl FakePort {
    fn sent(&self) -> Vec<LiveCommand> {
        self.sent.lock().unwrap().clone()
    }

    fn sent_count(&self, command: &LiveCommand) -> usize {
        self.sent().iter().filter(|c| *c == command).count()
    }

    fn hold_writes(&self) {
        *self.held.lock().unwrap() = true;
    }

    fn release_writes(&self) {
        *self.held.lock().unwrap() = false;
        self.gate.notify_waiters();
    }
}

impl SidecarPort for FakePort {
    fn send(&self, command: LiveCommand) -> BoxFuture<'_, Result<u64, VoiceError>> {
        Box::pin(async move {
            if *self.fail.lock().unwrap() {
                return Err(VoiceError::Internal(
                    "the speech sidecar is not running".to_owned(),
                ));
            }
            self.started.lock().unwrap().push(command.clone());
            loop {
                let released = self.gate.notified();
                if !*self.held.lock().unwrap() {
                    break;
                }
                released.await;
            }
            let mut sent = self.sent.lock().unwrap();
            sent.push(command);
            Ok(sent.len() as u64)
        })
    }
}

/// Lets the other side of a `join!` run before the script continues.
async fn settle() {
    tokio::time::sleep(Duration::from_millis(1)).await;
}

async fn connected() -> (SidecarAudio, Arc<FakePort>, Arc<LiveRoute>) {
    let port = Arc::new(FakePort::default());
    let route = Arc::new(LiveRoute::default());
    let audio = SidecarAudio::connect(port.clone(), route.clone())
        .await
        .unwrap();
    (audio, port, route)
}

/// The capture command is the second one sent, after the connect probe.
const CAPTURE_ID: u64 = 2;

fn chunk(seq: u32, bytes: &[u8]) -> SidecarEvent {
    SidecarEvent::AudioChunk {
        id: CAPTURE_ID,
        seq,
        pcm: STANDARD.encode(bytes),
    }
}

/// A capture the first chunk has already confirmed; that chunk is consumed.
async fn capturing() -> (SidecarAudio, Arc<FakePort>, Arc<LiveRoute>) {
    let (audio, port, route) = connected().await;
    let (started, ()) = tokio::join!(audio.start_capture(), async {
        settle().await;
        route.deliver(&chunk(0, &[7, 7]));
    });
    started.unwrap();
    assert_eq!(audio.next_chunk().await, Some(vec![7, 7]));
    (audio, port, route)
}

async fn connect_with(event: Option<SidecarEvent>) -> Result<SidecarAudio, LiveAudioError> {
    let port = Arc::new(FakePort::default());
    let route = Arc::new(LiveRoute::default());
    let (result, ()) = tokio::join!(SidecarAudio::connect(port, route.clone()), async {
        settle().await;
        if let Some(event) = event {
            route.deliver(&event);
        }
    });
    result
}

#[tokio::test(start_paused = true)]
async fn a_current_sidecar_stays_silent_and_connects_after_one_probe() {
    let (_audio, port, _route) = connected().await;
    assert_eq!(port.sent(), vec![LiveCommand::FlushPlayback]);
}

#[tokio::test(start_paused = true)]
async fn a_version_refusal_means_the_sidecar_is_too_old() {
    let error = SidecarEvent::Error {
        id: None,
        error: VoiceError::Internal(format!(
            "unsupported protocol version: {}",
            PROTOCOL_VERSION + 1
        )),
    };
    let result = connect_with(Some(error)).await;
    assert_eq!(
        result.err(),
        Some(LiveAudioError::SidecarTooOld {
            required: PROTOCOL_VERSION
        })
    );
}

#[tokio::test(start_paused = true)]
async fn an_unrelated_error_does_not_fail_the_probe() {
    let error = SidecarEvent::Error {
        id: Some(99),
        error: VoiceError::Busy("busy".to_owned()),
    };
    assert!(connect_with(Some(error)).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_that_exits_during_the_probe_is_unreachable() {
    let result = connect_with(Some(SidecarEvent::Exited)).await;
    assert!(matches!(result.err(), Some(LiveAudioError::Unreachable(_))));
}

#[tokio::test(start_paused = true)]
async fn a_failed_probe_send_is_unreachable() {
    let port = Arc::new(FakePort::default());
    *port.fail.lock().unwrap() = true;
    let route = Arc::new(LiveRoute::default());
    let shared: Arc<dyn SidecarPort> = port.clone();
    let result = SidecarAudio::connect(shared, route.clone()).await;

    assert!(matches!(result.err(), Some(LiveAudioError::Unreachable(_))));
    assert_eq!(
        Arc::strong_count(&port),
        1,
        "the hold travels with the port, so a kept clone would keep it"
    );
    assert!(lock(&route.slot).is_none());
}

#[tokio::test(start_paused = true)]
async fn a_failed_connect_keeps_neither_the_port_nor_the_route_subscription() {
    let port = Arc::new(FakePort::default());
    let route = Arc::new(LiveRoute::default());
    let shared: Arc<dyn SidecarPort> = port.clone();
    let (result, ()) = tokio::join!(SidecarAudio::connect(shared, route.clone()), async {
        settle().await;
        route.deliver(&SidecarEvent::Exited);
    });

    assert!(matches!(result.err(), Some(LiveAudioError::Unreachable(_))));
    assert_eq!(
        Arc::strong_count(&port),
        1,
        "the hold travels with the port, so a kept clone would keep it"
    );
    assert!(lock(&route.slot).is_none());
}

#[tokio::test(start_paused = true)]
async fn a_failing_microphone_surfaces_its_error() {
    let (audio, _port, route) = connected().await;
    let (started, ()) = tokio::join!(audio.start_capture(), async {
        settle().await;
        route.deliver(&SidecarEvent::Error {
            id: Some(CAPTURE_ID),
            error: VoiceError::MicUnavailable("no microphone".to_owned()),
        });
    });
    assert_eq!(started, Err(AudioError));
    assert_eq!(
        audio.last_error(),
        Some(VoiceError::MicUnavailable("no microphone".to_owned()))
    );
    assert_eq!(audio.next_chunk().await, None);
}

#[tokio::test(start_paused = true)]
async fn a_microphone_that_never_produces_audio_times_out() {
    let (audio, _port, _route) = connected().await;
    let started = Instant::now();
    assert_eq!(audio.start_capture().await, Err(AudioError));
    assert_eq!(started.elapsed(), START_TIMEOUT);
    assert!(audio.last_error().is_some());
}

#[tokio::test(start_paused = true)]
async fn chunks_decode_in_order_and_other_captures_are_ignored() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&chunk(1, &[1, 2]));
    route.deliver(&SidecarEvent::AudioChunk {
        id: 77,
        seq: 0,
        pcm: STANDARD.encode([9, 9]),
    });
    route.deliver(&chunk(2, &[3, 4]));
    route.deliver(&chunk(3, &[5, 6]));
    settle().await;
    assert_eq!(audio.next_chunk().await, Some(vec![1, 2]));
    assert_eq!(audio.next_chunk().await, Some(vec![3, 4]));
    assert_eq!(audio.next_chunk().await, Some(vec![5, 6]));
}

#[tokio::test(start_paused = true)]
async fn an_undecodable_chunk_fails_the_capture() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&SidecarEvent::AudioChunk {
        id: CAPTURE_ID,
        seq: 1,
        pcm: "not base64!".to_owned(),
    });
    settle().await;
    assert_eq!(audio.next_chunk().await, None);
    assert!(matches!(audio.last_error(), Some(VoiceError::Internal(_))));
}

#[tokio::test(start_paused = true)]
async fn capture_ends_when_the_sidecar_reports_the_device_released() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&chunk(1, &[1, 2]));
    route.deliver(&SidecarEvent::AudioEnd { id: CAPTURE_ID });
    settle().await;
    assert_eq!(audio.next_chunk().await, Some(vec![1, 2]));
    assert_eq!(audio.next_chunk().await, None);
    assert_eq!(audio.next_chunk().await, None);
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_that_never_confirms_stop_still_releases_within_a_second() {
    let (audio, port, _route) = capturing().await;
    let started = Instant::now();
    audio.stop().await;
    assert_eq!(started.elapsed(), STOP_TIMEOUT);
    assert_eq!(port.sent_count(&LiveCommand::CaptureStop), 1);
    assert_eq!(audio.next_chunk().await, None);
    assert!(audio.last_error().is_some());
}

#[tokio::test(start_paused = true)]
async fn stop_returns_as_soon_as_the_sidecar_confirms() {
    let (audio, _port, route) = capturing().await;
    let started = Instant::now();
    let ((), ()) = tokio::join!(audio.stop(), async {
        settle().await;
        route.deliver(&SidecarEvent::AudioEnd { id: CAPTURE_ID });
    });
    assert!(started.elapsed() < STOP_TIMEOUT);
    assert_eq!(audio.last_error(), None);
}

#[tokio::test(start_paused = true)]
async fn stop_returns_within_its_bound_when_the_sidecar_pipe_never_accepts_the_writes() {
    let (audio, port, _route) = capturing().await;
    port.hold_writes();
    let started = Instant::now();
    tokio::time::timeout(Duration::from_secs(10), audio.stop())
        .await
        .unwrap();
    assert_eq!(started.elapsed(), STOP_TIMEOUT);
    assert!(audio.last_error().is_some());
    assert_eq!(audio.next_chunk().await, None);
}

#[tokio::test(start_paused = true)]
async fn stop_stays_bounded_when_a_play_is_stuck_in_the_single_writer() {
    let (audio, port, _route) = capturing().await;
    port.hold_writes();
    let audio = Arc::new(audio);
    let play = tokio::spawn({
        let audio = Arc::clone(&audio);
        async move { audio.play(vec![1, 2, 3, 4]).await }
    });
    settle().await;
    let writes_before_stop = port.started.lock().unwrap().len();

    let started = Instant::now();
    tokio::time::timeout(Duration::from_secs(10), audio.stop())
        .await
        .unwrap();

    // The stuck play still owns the writer, so neither stop command was ever begun.
    assert_eq!(started.elapsed(), STOP_TIMEOUT);
    assert_eq!(port.started.lock().unwrap().len(), writes_before_stop);
    assert!(audio.last_error().is_some());
    play.abort();
}

#[tokio::test(start_paused = true)]
async fn a_play_cancelled_mid_write_still_leaves_the_whole_command_in_the_pipe() {
    let (audio, port, _route) = connected().await;
    port.hold_writes();
    let audio = Arc::new(audio);
    let caller = tokio::spawn({
        let audio = Arc::clone(&audio);
        async move { audio.play(vec![1, 2, 3, 4]).await }
    });
    settle().await;
    assert_eq!(port.started.lock().unwrap().len(), 2);

    caller.abort();
    settle().await;
    port.release_writes();
    settle().await;

    let play = LiveCommand::Play {
        seq: 0,
        pcm: STANDARD.encode([1, 2, 3, 4]),
    };
    assert_eq!(port.sent(), vec![LiveCommand::FlushPlayback, play]);
}

#[tokio::test(start_paused = true)]
async fn a_flush_after_a_cancelled_play_is_written_after_it_not_alongside_it() {
    let (audio, port, _route) = connected().await;
    port.hold_writes();
    let audio = Arc::new(audio);
    let play = tokio::spawn({
        let audio = Arc::clone(&audio);
        async move { audio.play(vec![1, 2, 3, 4]).await }
    });
    settle().await;
    play.abort();
    let flush = tokio::spawn({
        let audio = Arc::clone(&audio);
        async move { audio.flush_playback().await }
    });
    settle().await;

    let play_command = LiveCommand::Play {
        seq: 0,
        pcm: STANDARD.encode([1, 2, 3, 4]),
    };
    // The flush must wait behind the stuck play, so it has not begun writing yet.
    assert_eq!(
        *port.started.lock().unwrap(),
        vec![LiveCommand::FlushPlayback, play_command.clone()]
    );

    port.release_writes();
    tokio::time::timeout(Duration::from_secs(1), flush)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        port.sent(),
        vec![
            LiveCommand::FlushPlayback,
            play_command,
            LiveCommand::FlushPlayback
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_flush_cancelled_mid_write_still_completes_the_write() {
    let (audio, port, _route) = connected().await;
    port.hold_writes();
    let audio = Arc::new(audio);
    let caller = tokio::spawn({
        let audio = Arc::clone(&audio);
        async move { audio.flush_playback().await }
    });
    settle().await;

    caller.abort();
    settle().await;
    port.release_writes();
    settle().await;

    assert_eq!(port.sent_count(&LiveCommand::FlushPlayback), 2);
}

#[tokio::test(start_paused = true)]
async fn flushing_playback_sends_play_audio_flush() {
    let (audio, port, _route) = connected().await;
    audio.flush_playback().await;
    assert_eq!(port.sent_count(&LiveCommand::FlushPlayback), 2);
}

#[tokio::test(start_paused = true)]
async fn played_audio_reaches_the_sidecar_as_numbered_base64_blocks() {
    let (audio, port, _route) = connected().await;
    audio.play(vec![1, 2, 3, 4]).await.unwrap();
    audio.play(vec![5, 6]).await.unwrap();
    let sent = port.sent();
    assert_eq!(
        sent[1..],
        [
            LiveCommand::Play {
                seq: 0,
                pcm: STANDARD.encode([1, 2, 3, 4])
            },
            LiveCommand::Play {
                seq: 1,
                pcm: STANDARD.encode([5, 6])
            },
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_busy_refusal_from_the_sidecar_fails_the_next_play_once() {
    let (audio, _port, route) = connected().await;
    route.deliver(&SidecarEvent::Error {
        id: Some(50),
        error: VoiceError::Busy("live playback is full".to_owned()),
    });
    settle().await;
    assert_eq!(audio.play(vec![1, 2]).await, Err(AudioError));
    assert_eq!(
        audio.last_error(),
        Some(VoiceError::Busy("live playback is full".to_owned()))
    );
    assert_eq!(audio.play(vec![1, 2]).await, Ok(()));
}

/// Three seconds of 24 kHz mono PCM16.
fn three_seconds() -> Vec<u8> {
    vec![0; 24_000 * 3 * 2]
}

#[tokio::test(start_paused = true)]
async fn playback_waits_rather_than_overrunning_the_sidecar_queue() {
    let (audio, _port, _route) = connected().await;
    audio.play(three_seconds()).await.unwrap();
    let started = Instant::now();
    audio.play(three_seconds()).await.unwrap();
    // 3 s queued + 3 s new is 2 s over the app's 4 s cap.
    assert_eq!(started.elapsed(), Duration::from_secs(2));
}

#[tokio::test(start_paused = true)]
async fn a_flush_clears_the_queued_estimate() {
    let (audio, _port, _route) = connected().await;
    audio.play(three_seconds()).await.unwrap();
    audio.flush_playback().await;
    let started = Instant::now();
    audio.play(three_seconds()).await.unwrap();
    assert_eq!(started.elapsed(), Duration::ZERO);
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_exit_ends_capture_with_an_error() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&SidecarEvent::Exited);
    settle().await;
    assert_eq!(audio.next_chunk().await, None);
    assert!(matches!(audio.last_error(), Some(VoiceError::Internal(_))));
}

#[tokio::test(start_paused = true)]
async fn a_reader_that_stalls_loses_new_chunks_but_still_sees_the_end() {
    let (audio, _port, route) = capturing().await;
    for byte in 0..(CAPTURE_QUEUE * 2) as u8 {
        route.deliver(&chunk(u32::from(byte) + 1, &[byte]));
        settle().await;
    }
    route.deliver(&SidecarEvent::AudioEnd { id: CAPTURE_ID });
    settle().await;
    let mut kept = Vec::new();
    while let Some(bytes) = audio.next_chunk().await {
        kept.push(bytes[0]);
    }
    // The last queue slot is the end marker's, so one fewer chunk than the queue holds survives.
    let expected: Vec<u8> = (0..(CAPTURE_QUEUE - 1) as u8).collect();
    assert_eq!(kept, expected);
}

#[tokio::test(start_paused = true)]
async fn an_event_flood_is_bounded_and_still_delivers_the_end_of_the_capture() {
    let route = LiveRoute::default();
    let mut events = route.subscribe();
    for seq in 0..(EVENT_QUEUE * 2) as u32 {
        route.deliver(&chunk(seq, &[1]));
    }
    route.deliver(&SidecarEvent::AudioEnd { id: CAPTURE_ID });
    let mut chunks = 0;
    let mut ended = false;
    while let Ok(event) = events.try_recv() {
        match event {
            SidecarEvent::AudioChunk { .. } => chunks += 1,
            SidecarEvent::AudioEnd { .. } => ended = true,
            _ => {}
        }
    }
    assert_eq!(chunks, EVENT_QUEUE - CONTROL_RESERVE);
    assert!(ended);
}

#[tokio::test(start_paused = true)]
async fn dropping_audio_that_is_still_capturing_stops_the_capture() {
    let (audio, port, _route) = capturing().await;
    assert_eq!(port.sent_count(&LiveCommand::CaptureStop), 0);
    drop(audio);
    settle().await;
    assert_eq!(port.sent_count(&LiveCommand::CaptureStop), 1);
}

#[tokio::test(start_paused = true)]
async fn dropping_audio_whose_capture_already_ended_sends_no_stop() {
    let (audio, port, route) = capturing().await;
    route.deliver(&SidecarEvent::AudioEnd { id: CAPTURE_ID });
    settle().await;
    drop(audio);
    settle().await;
    assert_eq!(port.sent_count(&LiveCommand::CaptureStop), 0);
}
