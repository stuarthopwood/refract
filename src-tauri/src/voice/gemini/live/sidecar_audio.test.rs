use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::time::Instant;

use super::*;

/// Records every command; the ids it hands out count up from 1, so the first command is 1.
#[derive(Default)]
struct FakePort {
    sent: Mutex<Vec<LiveCommand>>,
    fail: Mutex<bool>,
}

impl FakePort {
    fn sent(&self) -> Vec<LiveCommand> {
        self.sent.lock().unwrap().clone()
    }

    fn sent_count(&self, command: &LiveCommand) -> usize {
        self.sent().iter().filter(|c| *c == command).count()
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

fn hello(version: u32) -> SidecarEvent {
    SidecarEvent::Hello { version }
}

async fn connected() -> (SidecarAudio, Arc<FakePort>, Arc<LiveRoute>) {
    let port = Arc::new(FakePort::default());
    let route = Arc::new(LiveRoute::default());
    let (audio, ()) = tokio::join!(SidecarAudio::connect(port.clone(), route.clone()), async {
        settle().await;
        route.deliver(&hello(4));
    });
    (audio.unwrap(), port, route)
}

/// The capture command is the second one sent, after `hello`.
const CAPTURE_ID: u64 = 2;

async fn capturing() -> (SidecarAudio, Arc<FakePort>, Arc<LiveRoute>) {
    let (audio, port, route) = connected().await;
    let (started, ()) = tokio::join!(audio.start_capture(), async {
        settle().await;
        route.deliver(&SidecarEvent::CaptureStreaming { id: CAPTURE_ID });
    });
    started.unwrap();
    (audio, port, route)
}

fn chunk(seq: u64, bytes: &[u8]) -> SidecarEvent {
    SidecarEvent::CaptureChunk {
        id: CAPTURE_ID,
        seq,
        pcm: STANDARD.encode(bytes),
    }
}

async fn handshake_with(event: Option<SidecarEvent>) -> Result<SidecarAudio, LiveAudioError> {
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
async fn a_v4_sidecar_connects() {
    assert!(handshake_with(Some(hello(4))).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_below_v4_is_too_old() {
    let result = handshake_with(Some(hello(2))).await;
    assert_eq!(
        result.err(),
        Some(LiveAudioError::SidecarTooOld { found: Some(2) })
    );
}

#[tokio::test(start_paused = true)]
async fn a_version_error_means_the_sidecar_is_too_old() {
    let error = SidecarEvent::Error {
        id: None,
        error: VoiceError::Internal("unsupported protocol version: 4".to_owned()),
    };
    let result = handshake_with(Some(error)).await;
    assert_eq!(
        result.err(),
        Some(LiveAudioError::SidecarTooOld { found: None })
    );
}

#[tokio::test(start_paused = true)]
async fn a_silent_sidecar_is_unresponsive_after_two_seconds() {
    let started = Instant::now();
    let result = handshake_with(None).await;
    assert_eq!(result.err(), Some(LiveAudioError::Unresponsive));
    assert_eq!(started.elapsed(), Duration::from_secs(2));
}

#[tokio::test(start_paused = true)]
async fn an_unrelated_error_does_not_end_the_handshake() {
    let port = Arc::new(FakePort::default());
    let route = Arc::new(LiveRoute::default());
    let (result, ()) = tokio::join!(SidecarAudio::connect(port, route.clone()), async {
        settle().await;
        route.deliver(&SidecarEvent::Error {
            id: Some(99),
            error: VoiceError::Busy("busy".to_owned()),
        });
        settle().await;
        route.deliver(&hello(4));
    });
    assert!(result.is_ok());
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
async fn chunks_decode_in_order_and_other_captures_are_ignored() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&chunk(0, &[1, 2]));
    route.deliver(&SidecarEvent::CaptureChunk {
        id: 77,
        seq: 0,
        pcm: STANDARD.encode([9, 9]),
    });
    route.deliver(&chunk(1, &[3, 4]));
    route.deliver(&chunk(2, &[5, 6]));
    settle().await;
    assert_eq!(audio.next_chunk().await, Some(vec![1, 2]));
    assert_eq!(audio.next_chunk().await, Some(vec![3, 4]));
    assert_eq!(audio.next_chunk().await, Some(vec![5, 6]));
}

#[tokio::test(start_paused = true)]
async fn capture_ends_when_the_sidecar_reports_the_device_released() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&chunk(0, &[1, 2]));
    route.deliver(&SidecarEvent::CaptureStreamStopped { id: CAPTURE_ID });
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
    assert_eq!(started.elapsed(), Duration::from_secs(1));
    assert_eq!(port.sent_count(&LiveCommand::CaptureStreamStop), 1);
    assert_eq!(audio.next_chunk().await, None);
    assert!(audio.last_error().is_some());
}

#[tokio::test(start_paused = true)]
async fn stop_returns_as_soon_as_the_sidecar_confirms() {
    let (audio, _port, route) = capturing().await;
    let started = Instant::now();
    let ((), ()) = tokio::join!(audio.stop(), async {
        settle().await;
        route.deliver(&SidecarEvent::CaptureStreamStopped { id: 99 });
    });
    assert!(started.elapsed() < Duration::from_secs(1));
    assert_eq!(audio.last_error(), None);
}

#[tokio::test(start_paused = true)]
async fn flushing_playback_sends_play_stop() {
    let (audio, port, _route) = connected().await;
    audio.flush_playback().await;
    assert_eq!(port.sent_count(&LiveCommand::PlayStop), 1);
}

#[tokio::test(start_paused = true)]
async fn played_audio_reaches_the_sidecar_as_base64() {
    let (audio, port, _route) = connected().await;
    audio.play(vec![1, 2, 3, 4]).await.unwrap();
    assert_eq!(
        port.sent().last(),
        Some(&LiveCommand::PlayPcm(STANDARD.encode([1, 2, 3, 4])))
    );
}

#[tokio::test(start_paused = true)]
async fn a_playback_error_from_the_sidecar_fails_the_next_play() {
    let (audio, _port, route) = connected().await;
    route.deliver(&SidecarEvent::Error {
        id: Some(50),
        error: VoiceError::AudioOutputUnavailable("no speaker".to_owned()),
    });
    settle().await;
    assert_eq!(audio.play(vec![1, 2]).await, Err(AudioError));
    assert_eq!(audio.play(vec![1, 2]).await, Ok(()));
}

#[tokio::test(start_paused = true)]
async fn a_sidecar_exit_ends_capture_with_an_error() {
    let (audio, _port, route) = capturing().await;
    route.deliver(&SidecarEvent::Exited);
    settle().await;
    assert_eq!(audio.next_chunk().await, None);
    assert!(matches!(audio.last_error(), Some(VoiceError::Internal(_))));
}
