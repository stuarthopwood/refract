use std::sync::atomic::AtomicU64;
use std::sync::mpsc::channel;
use std::sync::Condvar;

use super::*;
use crate::capture::CaptureError;
use crate::engine::EngineError;
use crate::playback::{FakeEvent, FakeOutput};
use crate::protocol::{decode_line, CaptureMode, DeviceInfo};
use crate::session::Settings;

#[derive(Default)]
struct FakeCapture {
    pending: Vec<f32>,
    tail: Vec<f32>,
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
        std::mem::take(&mut self.tail)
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

fn chunk_seqs(events: &[Event]) -> Vec<u32> {
    events
        .iter()
        .filter_map(|e| match e {
            Event::AudioChunk { seq, .. } => Some(*seq),
            _ => None,
        })
        .collect()
}

/// `seconds` of silence at `rate`, as the base64 PCM16 a `livePlay` carries.
fn silence(rate: u32, seconds: f64) -> String {
    encode_pcm16(&vec![0; (f64::from(rate) * seconds) as usize])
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
        let Event::AudioChunk { id, pcm, .. } = event else {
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
fn captured_samples_are_clamped_into_little_endian_pcm16() {
    let mut live = Live::default();
    let mut capture = FakeCapture {
        tail: vec![0.5, -1.0, 2.0, 0.0],
        ..FakeCapture::default()
    };
    live.start(1, &mut capture, Instant::now()).unwrap();
    let events = live.stop(&mut capture);
    let Event::AudioChunk { pcm, .. } = &events[0] else {
        panic!("{events:?}")
    };
    assert_eq!(decode_pcm16(pcm).unwrap(), vec![16384, -32767, 32767, 0]);
}

#[test]
fn stop_flushes_the_tail_ends_with_audio_end_and_releases_the_device_once() {
    let mut live = Live::default();
    let mut capture = FakeCapture::default();
    live.start(3, &mut capture, Instant::now()).unwrap();
    capture.tail = vec![0.0; CHUNK_SAMPLES / 2];
    assert!(live.capturing());

    let events = live.stop(&mut capture);
    assert_eq!(chunk_seqs(&events), vec![0]);
    assert_eq!(
        events.last(),
        Some(&Event::AudioEnd {
            id: 3,
            seconds: (CHUNK_SAMPLES / 2) as f64 / f64::from(TARGET_RATE),
        })
    );
    assert_eq!(capture.stops, 1);
    assert!(!live.capturing());
    assert_eq!(live.next_pump(), None);

    // A repeated stop has nothing left to answer and must not release the device again.
    assert!(live.stop(&mut capture).is_empty());
    assert_eq!(capture.stops, 1);
}

#[test]
fn a_stop_with_no_stream_leaves_a_dictation_recording_alone() {
    let mut live = Live::default();
    let mut capture = FakeCapture::default();
    assert!(live.stop(&mut capture).is_empty());
    assert_eq!(capture.stops, 0);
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
fn live_capture_is_refused_while_the_microphone_is_in_use() {
    let mut s = session(FakeCapture::default());
    s.live_command(Command::LiveCaptureStart { id: 1 }).unwrap();
    s.live_command(Command::LiveCaptureStart { id: 2 }).unwrap();
    s.recording = Some(crate::session::Recording::new(1, CaptureMode::Transcribe));
    s.live_stop().unwrap();
    s.live_command(Command::LiveCaptureStart { id: 3 }).unwrap();
    let events = written(&s);
    for (event, id) in events
        .iter()
        .filter(|e| matches!(e, Event::Error { .. }))
        .zip([2, 3])
    {
        assert!(
            matches!(
                event,
                Event::Error { id: Some(got), code: ErrorCode::Busy, .. } if *got == id
            ),
            "{events:?}"
        );
    }
    assert_eq!(s.capture.starts, 1);
}

#[test]
fn a_live_capture_that_cannot_open_reports_the_device_error() {
    let capture = FakeCapture {
        start_error: Some(CaptureError {
            code: ErrorCode::MicUnavailable,
            message: "no mic".to_owned(),
        }),
        ..FakeCapture::default()
    };
    let mut s = session(capture);
    s.live_command(Command::LiveCaptureStart { id: 5 }).unwrap();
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
fn the_loop_wakes_for_the_next_chunk_while_capturing_and_stop_ends_the_stream() {
    let mut s = session(FakeCapture::default());
    assert!(!s.polling());
    s.live_command(Command::LiveCaptureStart { id: 1 }).unwrap();
    assert!(s.polling());
    assert_eq!(Some(s.next_wake()), s.live.next_pump());

    s.live_stop().unwrap();
    assert!(!s.polling());
    assert_eq!(
        written(&s),
        vec![Event::AudioEnd {
            id: 1,
            seconds: 0.0
        }]
    );
    assert_eq!(s.capture.stops, 1);
}

#[test]
fn live_play_without_an_audio_output_is_an_error() {
    let mut s = session(FakeCapture::default());
    s.live_command(Command::LivePlay {
        id: 6,
        seq: 0,
        sample_rate: 24_000,
        pcm: encode_pcm16(&[0]),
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
fn live_play_is_busy_during_dictation_but_allowed_while_a_live_capture_runs() {
    let play = |id| Command::LivePlay {
        id,
        seq: 0,
        sample_rate: 24_000,
        pcm: encode_pcm16(&[0]),
    };

    // Outside Live the recording rule is unchanged.
    let mut dictation = session(FakeCapture::default());
    dictation.recording = Some(crate::session::Recording::new(1, CaptureMode::Transcribe));
    dictation.live_command(play(1)).unwrap();
    assert!(matches!(
        written(&dictation).as_slice(),
        [Event::Error {
            id: Some(1),
            code: ErrorCode::Busy,
            ..
        }]
    ));

    // While Live captures, play passes the busy gate (it then fails only for lack of a speaker)
    // and the capture carries on.
    let mut duplex = session(FakeCapture::default());
    duplex
        .live_command(Command::LiveCaptureStart { id: 2 })
        .unwrap();
    duplex.live_command(play(3)).unwrap();
    assert!(matches!(
        written(&duplex).as_slice(),
        [Event::Error {
            id: Some(3),
            code: ErrorCode::AudioOutputUnavailable,
            ..
        }]
    ));
    assert!(duplex.live.capturing());
}

#[test]
fn live_play_opens_the_device_at_the_given_rate_and_pushes_the_samples() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    live.play(
        0,
        24_000,
        &encode_pcm16(&[16384, -16384]),
        Some(output.clone()),
    )
    .unwrap();
    wait_until(|| {
        output
            .events()
            .iter()
            .any(|e| matches!(e, FakeEvent::Chunk(_)))
    });
    let events = output.events();
    assert_eq!(events[0], FakeEvent::Open(24_000));
    assert_eq!(events[1], FakeEvent::Chunk(vec![0.5, -0.5]));
}

#[test]
fn undecodable_playback_audio_is_refused() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    let err = live
        .play(0, 24_000, "not base64!", Some(output))
        .unwrap_err();
    assert_eq!(err.0, ErrorCode::Internal);
}

#[test]
fn a_device_that_will_not_open_fails_the_command() {
    let output = Arc::new(FakeOutput::failing(EngineError::new(
        ErrorCode::AudioOutputUnavailable,
        "busy",
    )));
    let mut live = Live::default();
    let err = live
        .play(0, 24_000, &encode_pcm16(&[0]), Some(output))
        .unwrap_err();
    assert_eq!(err, (ErrorCode::AudioOutputUnavailable, "busy".to_owned()));
}

#[test]
fn flush_clears_the_output() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    live.play(0, 24_000, &encode_pcm16(&[1000]), Some(output.clone()))
        .unwrap();
    wait_until(|| {
        output
            .events()
            .iter()
            .any(|e| matches!(e, FakeEvent::Chunk(_)))
    });
    live.flush();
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
fn flush_drops_audio_queued_behind_a_blocked_push() {
    let output = Arc::new(GatedOutput::default());
    let mut live = Live::default();
    live.play(0, 24_000, &encode_pcm16(&[0; 3]), Some(output.clone()))
        .unwrap();
    wait_until(|| output.state.lock().unwrap().entered);
    live.play(1, 24_000, &encode_pcm16(&[0; 5]), Some(output.clone()))
        .unwrap();

    live.flush();
    // Dropping joins the playback thread, so every block it will ever push has been pushed.
    drop(live);
    assert_eq!(output.state.lock().unwrap().pushed, vec![3]);
}

#[test]
fn audio_played_after_a_flush_is_not_dropped() {
    let output = Arc::new(FakeOutput::default());
    let mut live = Live::default();
    live.play(0, 24_000, &encode_pcm16(&[0]), Some(output.clone()))
        .unwrap();
    live.flush();
    live.play(1, 24_000, &encode_pcm16(&[0; 4]), Some(output.clone()))
        .unwrap();
    wait_until(|| output.events().contains(&FakeEvent::Chunk(vec![0.0; 4])));
}

#[test]
fn a_full_playback_buffer_answers_busy_until_a_flush_makes_room() {
    // The gated output never drains, so queued audio stays counted.
    let output = Arc::new(GatedOutput::default());
    let mut live = Live::default();
    live.play(0, 24_000, &silence(24_000, 3.0), Some(output.clone()))
        .unwrap();
    live.play(1, 24_000, &silence(24_000, 1.5), Some(output.clone()))
        .unwrap();

    let err = live
        .play(2, 24_000, &silence(24_000, 1.0), Some(output.clone()))
        .unwrap_err();
    assert_eq!(err.0, ErrorCode::Busy);
    assert!(err.1.contains('2'), "{err:?}");

    live.flush();
    live.play(3, 24_000, &silence(24_000, 1.0), Some(output.clone()))
        .unwrap();
}

#[test]
fn a_single_block_longer_than_the_cap_is_taken_when_nothing_waits() {
    let output = Arc::new(GatedOutput::default());
    let mut live = Live::default();
    live.play(0, 24_000, &silence(24_000, 6.0), Some(output.clone()))
        .unwrap();
    let err = live
        .play(1, 24_000, &silence(24_000, 0.5), Some(output))
        .unwrap_err();
    assert_eq!(err.0, ErrorCode::Busy);
}

#[test]
fn a_busy_live_play_reaches_the_session_as_an_error_carrying_the_play_id() {
    let output: Arc<dyn Output> = Arc::new(GatedOutput::default());
    let mut s = session(FakeCapture::default());
    s.live
        .play(0, 24_000, &silence(24_000, 4.0), Some(Arc::clone(&output)))
        .unwrap();
    let Err((code, message)) = s.live.play(1, 24_000, &silence(24_000, 2.0), Some(output)) else {
        panic!("expected backpressure")
    };
    s.error(Some(9), code, message).unwrap();
    assert!(matches!(
        written(&s).as_slice(),
        [Event::Error {
            id: Some(9),
            code: ErrorCode::Busy,
            ..
        }]
    ));
}
