use std::sync::mpsc::channel;
use std::sync::{Condvar, Mutex};
use std::time::Duration;

use super::*;
use crate::capture::CaptureError;
use crate::engine::EngineError;
use crate::playback::{FakeEvent, FakeOutput};
use crate::protocol::{decode_line, DeviceInfo};
use crate::session::Settings;

#[derive(Default)]
struct FakeCapture {
    pending: Vec<f32>,
    starts: usize,
    stops: usize,
    start_error: Option<CaptureError>,
    drain_error: Option<CaptureError>,
}

impl Capture for FakeCapture {
    fn start(&mut self, _device_id: Option<&str>) -> Result<(), CaptureError> {
        if let Some(e) = self.start_error.take() {
            return Err(e);
        }
        self.starts += 1;
        Ok(())
    }

    fn drain(&mut self) -> Result<Vec<f32>, CaptureError> {
        match self.drain_error.take() {
            Some(e) => Err(e),
            None => Ok(std::mem::take(&mut self.pending)),
        }
    }

    fn stop(&mut self) -> Vec<f32> {
        self.stops += 1;
        Vec::new()
    }

    fn devices(&mut self) -> Result<Vec<DeviceInfo>, CaptureError> {
        Ok(Vec::new())
    }
}

fn disconnected() -> CaptureError {
    CaptureError {
        code: ErrorCode::MicDisconnected,
        message: "gone".to_owned(),
    }
}

fn session(capture: FakeCapture) -> Session<FakeCapture, Vec<u8>, Vec<u8>> {
    let (jobs, _queue) = channel();
    Session {
        capture,
        out: Vec::new(),
        log: Vec::new(),
        jobs,
        cancelled: Arc::new(AtomicU64::new(0)),
        speech: None,
        live: Live::default(),
        next_take: 1,
        settings: Settings::default(),
        recording: None,
        next_level: Instant::now(),
        version: 1,
    }
}

fn written(session: &Session<FakeCapture, Vec<u8>, Vec<u8>>) -> Vec<Event> {
    String::from_utf8(session.out.clone())
        .unwrap()
        .lines()
        .map(|line| decode_line::<Event>(line).unwrap())
        .collect()
}

fn wait_until(mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting");
        thread::sleep(Duration::from_millis(5));
    }
}

fn chunk_seqs(events: &[Event]) -> Vec<u64> {
    events
        .iter()
        .filter_map(|e| match e {
            Event::CaptureChunk { seq, .. } => Some(*seq),
            _ => None,
        })
        .collect()
}

#[test]
fn hello_answers_with_the_protocol_version_in_version_four_framing() {
    let mut s = session(FakeCapture::default());
    s.live_command(Command::Hello).unwrap();
    let wire = String::from_utf8(s.out.clone()).unwrap();
    assert_eq!(wire, "{\"v\":4,\"type\":\"hello\",\"version\":4}\n");
}

#[test]
fn chunks_are_forty_milliseconds_and_their_seq_counts_up() {
    let mut live = Live::default();
    let mut capture = FakeCapture::default();
    let t0 = Instant::now();
    live.start(7, &mut capture, t0).unwrap();

    capture.pending = vec![0.0; CHUNK_SAMPLES * 2 + 100];
    let first = live.pump(&mut capture, t0 + CHUNK_INTERVAL);
    assert_eq!(chunk_seqs(&first), vec![0, 1]);
    for event in &first {
        let Event::CaptureChunk { id, pcm, .. } = event else {
            panic!("{event:?}")
        };
        assert_eq!(*id, 7);
        assert_eq!(decode_pcm16(pcm).unwrap().len(), CHUNK_SAMPLES);
    }

    // The 100 leftover samples complete a chunk with the next 540.
    capture.pending = vec![0.0; CHUNK_SAMPLES - 100];
    let second = live.pump(&mut capture, t0 + CHUNK_INTERVAL * 2);
    assert_eq!(chunk_seqs(&second), vec![2]);
}

#[test]
fn nothing_is_drained_before_the_interval_has_passed() {
    let mut live = Live::default();
    let mut capture = FakeCapture::default();
    let t0 = Instant::now();
    live.start(1, &mut capture, t0).unwrap();
    capture.pending = vec![0.0; CHUNK_SAMPLES];
    assert!(live.pump(&mut capture, t0).is_empty());
    assert_eq!(capture.pending.len(), CHUNK_SAMPLES);
    assert_eq!(live.next_pump(), Some(t0 + CHUNK_INTERVAL));
}

#[test]
fn samples_are_encoded_as_little_endian_pcm16() {
    let bytes = STANDARD
        .decode(encode_pcm16(&[0.5, -1.0, 2.0, 0.0]))
        .unwrap();
    assert_eq!(bytes, [0x00, 0x40, 0x01, 0x80, 0xff, 0x7f, 0x00, 0x00]);
}

#[test]
fn decoded_pcm16_round_trips_within_one_step() {
    let samples = [0.25, -0.75, 0.0, 0.999];
    let decoded = decode_pcm16(&encode_pcm16(&samples)).unwrap();
    for (a, b) in samples.iter().zip(&decoded) {
        assert!((a - b).abs() < 1.0 / 16384.0, "{a} vs {b}");
    }
}

#[test]
fn undecodable_playback_audio_is_refused() {
    assert!(decode_pcm16("not base64!").is_err());
    // Three bytes are not whole 16-bit samples.
    assert!(decode_pcm16(&STANDARD.encode([1, 2, 3])).is_err());
}

#[test]
fn stop_releases_the_device_once_and_answers_with_stopped() {
    let mut live = Live::default();
    let mut capture = FakeCapture::default();
    live.start(3, &mut capture, Instant::now()).unwrap();
    assert!(live.capturing());

    assert_eq!(
        live.stop(3, &mut capture),
        Event::CaptureStreamStopped { id: 3 }
    );
    assert_eq!(capture.stops, 1);
    assert!(!live.capturing());
    assert_eq!(live.next_pump(), None);

    // A repeated stop is still answered but the device is not released a second time.
    assert_eq!(
        live.stop(3, &mut capture),
        Event::CaptureStreamStopped { id: 3 }
    );
    assert_eq!(capture.stops, 1);
}

#[test]
fn a_stop_with_no_stream_leaves_a_dictation_recording_alone() {
    let mut s = session(FakeCapture::default());
    s.capture.starts = 1;
    s.recording = Some(crate::session::Recording::new(1));
    s.live_command(Command::CaptureStreamStop { id: 9 })
        .unwrap();
    assert_eq!(s.capture.stops, 0);
    assert!(s.recording.is_some());
    assert_eq!(written(&s), vec![Event::CaptureStreamStopped { id: 9 }]);
}

#[test]
fn a_device_that_goes_away_ends_the_stream_with_one_error() {
    let mut live = Live::default();
    let mut capture = FakeCapture::default();
    let t0 = Instant::now();
    live.start(4, &mut capture, t0).unwrap();
    capture.drain_error = Some(disconnected());

    let events = live.pump(&mut capture, t0 + CHUNK_INTERVAL);
    assert_eq!(
        events,
        vec![Event::Error {
            id: Some(4),
            code: ErrorCode::MicDisconnected,
            message: "gone".to_owned(),
        }]
    );
    assert_eq!(capture.stops, 1);
    assert!(live.pump(&mut capture, t0 + CHUNK_INTERVAL * 3).is_empty());
}

#[test]
fn capture_stream_is_refused_while_the_microphone_is_in_use() {
    let mut s = session(FakeCapture::default());
    s.live_command(Command::CaptureStream { id: 1 }).unwrap();
    s.live_command(Command::CaptureStream { id: 2 }).unwrap();
    let events = written(&s);
    assert_eq!(events[0], Event::CaptureStreaming { id: 1 });
    assert!(
        matches!(
            &events[1],
            Event::Error {
                id: Some(2),
                code: ErrorCode::Busy,
                ..
            }
        ),
        "{events:?}"
    );
    assert_eq!(s.capture.starts, 1);
}

#[test]
fn a_capture_stream_that_cannot_open_reports_the_device_error() {
    let capture = FakeCapture {
        start_error: Some(CaptureError {
            code: ErrorCode::MicUnavailable,
            message: "no mic".to_owned(),
        }),
        ..FakeCapture::default()
    };
    let mut s = session(capture);
    s.live_command(Command::CaptureStream { id: 5 }).unwrap();
    assert_eq!(
        written(&s),
        vec![Event::Error {
            id: Some(5),
            code: ErrorCode::MicUnavailable,
            message: "no mic".to_owned(),
        }]
    );
    assert!(!s.live.capturing());
}

#[test]
fn the_loop_wakes_for_the_next_chunk_while_streaming() {
    let mut s = session(FakeCapture::default());
    assert!(!s.polling());
    s.live_command(Command::CaptureStream { id: 1 }).unwrap();
    assert!(s.polling());
    assert_eq!(Some(s.next_wake()), s.live.next_pump());
}

#[test]
fn play_pcm_without_an_audio_output_is_an_error() {
    let mut s = session(FakeCapture::default());
    s.live_command(Command::PlayPcm {
        id: 6,
        pcm: encode_pcm16(&[0.0]),
    })
    .unwrap();
    assert!(
        matches!(
            written(&s).as_slice(),
            [Event::Error {
                id: Some(6),
                code: ErrorCode::AudioOutputUnavailable,
                ..
            }]
        ),
        "{:?}",
        written(&s)
    );
}

#[test]
fn play_pcm_opens_the_device_at_24_khz_and_pushes_the_samples() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    live.play(&encode_pcm16(&[0.5, -0.5]), Some(output.clone()))
        .unwrap();
    wait_until(|| {
        output
            .events()
            .iter()
            .any(|e| matches!(e, FakeEvent::Chunk(_)))
    });
    let events = output.events();
    assert_eq!(events[0], FakeEvent::Open(24_000));
    let FakeEvent::Chunk(samples) = &events[1] else {
        panic!("{events:?}")
    };
    assert_eq!(samples.len(), 2);
}

#[test]
fn a_device_that_will_not_open_fails_the_command() {
    let output = Arc::new(FakeOutput::failing(EngineError::new(
        ErrorCode::AudioOutputUnavailable,
        "busy",
    )));
    let mut live = Live::default();
    let err = live.play(&encode_pcm16(&[0.0]), Some(output)).unwrap_err();
    assert_eq!(err, (ErrorCode::AudioOutputUnavailable, "busy".to_owned()));
}

#[test]
fn play_stop_clears_the_output() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    live.play(&encode_pcm16(&[0.1]), Some(output.clone()))
        .unwrap();
    wait_until(|| {
        output
            .events()
            .iter()
            .any(|e| matches!(e, FakeEvent::Chunk(_)))
    });
    live.play_stop();
    assert_eq!(output.events().last(), Some(&FakeEvent::Clear));
}

/// An output whose first `push` blocks until `clear`, like a full device buffer.
#[derive(Default)]
struct GatedOutput {
    state: Mutex<GateState>,
    changed: Condvar,
}

#[derive(Default)]
struct GateState {
    entered: bool,
    released: bool,
    pushed: Vec<usize>,
}

impl Output for GatedOutput {
    fn open(&self, _sample_rate: u32) -> Result<(), EngineError> {
        Ok(())
    }

    fn push(&self, samples: &[f32]) -> Result<(), EngineError> {
        let mut state = self.state.lock().unwrap();
        state.entered = true;
        self.changed.notify_all();
        while !state.released {
            state = self.changed.wait(state).unwrap();
        }
        state.pushed.push(samples.len());
        Ok(())
    }

    fn clear(&self) {
        self.state.lock().unwrap().released = true;
        self.changed.notify_all();
    }

    fn drain(&self) {}
}

#[test]
fn play_stop_drops_audio_queued_behind_a_blocked_push() {
    let output = Arc::new(GatedOutput::default());
    let mut live = Live::default();
    live.play(&encode_pcm16(&[0.0; 3]), Some(output.clone()))
        .unwrap();
    wait_until(|| output.state.lock().unwrap().entered);
    live.play(&encode_pcm16(&[0.0; 5]), Some(output.clone()))
        .unwrap();

    live.play_stop();
    // Dropping joins the playback thread, so every block it will ever push has been pushed.
    drop(live);
    assert_eq!(output.state.lock().unwrap().pushed, vec![3]);
}

#[test]
fn audio_played_after_a_stop_is_not_dropped() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    live.play(&encode_pcm16(&[0.0]), Some(output.clone()))
        .unwrap();
    live.play_stop();
    live.play(&encode_pcm16(&[0.0; 4]), Some(output.clone()))
        .unwrap();
    // Dropping the player stops it, which would skip a block still queued.
    wait_until(|| output.events().contains(&FakeEvent::Chunk(vec![0.0; 4])));
}
