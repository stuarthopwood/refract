use std::io::{self, BufReader, Read};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use super::*;
use crate::capture::CaptureError;
use crate::protocol::DeviceInfo;

const TIMEOUT: Duration = Duration::from_secs(5);
const TEXT: &str = "dictated words";

#[derive(Default)]
struct CaptureState {
    pending: Vec<f32>,
    starts: Vec<Option<String>>,
    stops: usize,
    start_error: Option<CaptureError>,
    drain_error: Option<CaptureError>,
    devices: Vec<DeviceInfo>,
}

#[derive(Clone, Default)]
struct FakeCapture(Arc<Mutex<CaptureState>>);

impl FakeCapture {
    fn feed(&self, samples: &[f32]) {
        self.0.lock().unwrap().pending.extend_from_slice(samples);
    }
}

impl Capture for FakeCapture {
    fn start(&mut self, device_id: Option<&str>) -> Result<(), CaptureError> {
        let mut state = self.0.lock().unwrap();
        if let Some(error) = state.start_error.take() {
            return Err(error);
        }
        state.starts.push(device_id.map(str::to_owned));
        Ok(())
    }

    fn drain(&mut self) -> Result<Vec<f32>, CaptureError> {
        let mut state = self.0.lock().unwrap();
        match state.drain_error.take() {
            Some(error) => Err(error),
            None => Ok(std::mem::take(&mut state.pending)),
        }
    }

    fn stop(&mut self) -> Vec<f32> {
        let mut state = self.0.lock().unwrap();
        state.stops += 1;
        std::mem::take(&mut state.pending)
    }

    fn devices(&mut self) -> Result<Vec<DeviceInfo>, CaptureError> {
        Ok(self.0.lock().unwrap().devices.clone())
    }
}

struct FakeRecognizer {
    gate: Option<Receiver<()>>,
    panic_on_transcribe: bool,
    transcribed: Arc<Mutex<Vec<usize>>>,
}

impl Recognizer for FakeRecognizer {
    fn load(
        &mut self,
        _model_dir: &std::path::Path,
        _threads: u32,
    ) -> Result<LoadInfo, EngineError> {
        if let Some(gate) = &self.gate {
            gate.recv().unwrap();
        }
        Ok(LoadInfo { load_ms: 7 })
    }

    fn transcribe(&mut self, samples: &[f32]) -> Result<Transcript, EngineError> {
        assert!(!self.panic_on_transcribe, "boom");
        self.transcribed.lock().unwrap().push(samples.len());
        Ok(Transcript {
            text: TEXT.to_owned(),
            infer_ms: 3,
        })
    }
}

/// Reads from a channel so a test can feed commands one at a time; EOF once the sender drops.
struct PipeReader {
    chunks: Receiver<Vec<u8>>,
    current: io::Cursor<Vec<u8>>,
}

impl Read for PipeReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        loop {
            let n = self.current.read(buf)?;
            if n > 0 {
                return Ok(n);
            }
            match self.chunks.recv() {
                Ok(next) => self.current = io::Cursor::new(next),
                Err(_) => return Ok(0),
            }
        }
    }
}

#[derive(Clone, Default)]
struct SharedBuf(Arc<Mutex<Vec<u8>>>);

impl Write for SharedBuf {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct Harness {
    commands: Option<Sender<Vec<u8>>>,
    output: SharedBuf,
    log: SharedBuf,
    consumed: usize,
    capture: FakeCapture,
    transcribed: Arc<Mutex<Vec<usize>>>,
    handle: JoinHandle<io::Result<Outcome>>,
}

#[derive(Default)]
struct Options {
    gate: Option<Receiver<()>>,
    panic_on_transcribe: bool,
    engine_error: Option<EngineError>,
    capture: FakeCapture,
}

impl Harness {
    fn new() -> Self {
        Self::with(Options::default())
    }

    fn with(options: Options) -> Self {
        let (commands, chunks) = channel();
        let output = SharedBuf::default();
        let log = SharedBuf::default();
        let transcribed = Arc::new(Mutex::new(Vec::new()));
        let recognizer_calls = Arc::clone(&transcribed);
        let Options {
            gate,
            panic_on_transcribe,
            engine_error,
            capture,
        } = options;
        let settings = Settings {
            default_threads: 2,
            level_interval: Duration::from_millis(10),
        };
        let handle = thread::spawn({
            let capture = capture.clone();
            let output = output.clone();
            let log = log.clone();
            move || {
                run(
                    settings,
                    move || match engine_error {
                        Some(error) => Err(error),
                        None => Ok(FakeRecognizer {
                            gate,
                            panic_on_transcribe,
                            transcribed: recognizer_calls,
                        }),
                    },
                    capture,
                    BufReader::new(PipeReader {
                        chunks,
                        current: io::Cursor::new(Vec::new()),
                    }),
                    output,
                    log,
                )
            }
        });
        Self {
            commands: Some(commands),
            output,
            log,
            consumed: 0,
            capture,
            transcribed,
            handle,
        }
    }

    fn send(&self, command: &Command) {
        let line = encode_line(command).unwrap().into_bytes();
        self.commands.as_ref().unwrap().send(line).unwrap();
    }

    fn send_raw(&self, text: &str) {
        self.commands
            .as_ref()
            .unwrap()
            .send(text.as_bytes().to_vec())
            .unwrap();
    }

    fn try_event(&mut self) -> Option<Event> {
        take_event(&self.output, &mut self.consumed)
    }

    fn next_event(&mut self) -> Event {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            if let Some(event) = self.try_event() {
                return event;
            }
            assert!(Instant::now() < deadline, "no event within {TIMEOUT:?}");
            thread::sleep(Duration::from_millis(2));
        }
    }

    /// The next event that is not a level meter reading.
    fn next_reply(&mut self) -> Event {
        loop {
            let event = self.next_event();
            if !matches!(event, Event::Level { .. }) {
                return event;
            }
        }
    }

    /// Closes stdin, waits for the loop to end, and returns how it ended, the events it had not
    /// yet been asked for, and everything it wrote to stderr.
    fn finish(mut self) -> (Outcome, Vec<Event>, String) {
        drop(self.commands.take());
        let outcome = self.handle.join().unwrap().unwrap();
        let mut rest = Vec::new();
        while let Some(event) = take_event(&self.output, &mut self.consumed) {
            rest.push(event);
        }
        let log = String::from_utf8(self.log.0.lock().unwrap().clone()).unwrap();
        (outcome, rest, log)
    }
}

fn take_event(output: &SharedBuf, consumed: &mut usize) -> Option<Event> {
    let bytes = output.0.lock().unwrap().clone();
    let rest = &bytes[*consumed..];
    let end = rest.iter().position(|b| *b == b'\n')?;
    *consumed += end + 1;
    Some(decode_line(std::str::from_utf8(&rest[..end]).unwrap()).unwrap())
}

fn start(id: u64) -> Command {
    Command::Start {
        id,
        device_id: None,
    }
}

fn load(id: u64) -> Command {
    Command::Load {
        id,
        model_dir: "models".to_owned(),
        threads: 1,
    }
}

fn capture_error(code: ErrorCode) -> CaptureError {
    CaptureError {
        code,
        message: "fake".to_owned(),
    }
}

fn error_of(event: Event) -> (Option<u64>, ErrorCode) {
    match event {
        Event::Error { id, code, .. } => (id, code),
        other => panic!("expected an error, got {other:?}"),
    }
}

#[test]
fn start_before_load_transcribes_after_ready() {
    let (release, gate) = channel();
    let mut h = Harness::with(Options {
        gate: Some(gate),
        ..Options::default()
    });

    h.send(&start(1));
    h.capture.feed(&[0.1; 1600]);
    h.send(&load(2));
    h.send(&Command::Stop { id: 3 });
    thread::sleep(Duration::from_millis(60));
    while let Some(event) = h.try_event() {
        assert!(
            matches!(event, Event::Level { .. }),
            "nothing but levels may be reported while the model loads, got {event:?}"
        );
    }
    release.send(()).unwrap();

    assert_eq!(h.next_reply(), Event::Ready { id: 2, load_ms: 7 });
    assert_eq!(
        h.next_reply(),
        Event::Transcript {
            id: 3,
            text: TEXT.to_owned(),
            audio_ms: 100,
            infer_ms: 3
        }
    );
    assert_eq!(*h.transcribed.lock().unwrap(), vec![1600]);
}

#[test]
fn stop_without_start_returns_an_error_with_the_commands_id() {
    let mut h = Harness::new();

    h.send(&Command::Stop { id: 7 });

    assert_eq!(error_of(h.next_reply()), (Some(7), ErrorCode::Internal));
}

#[test]
fn a_second_start_is_busy_and_the_first_recording_survives() {
    let mut h = Harness::new();
    h.send(&load(1));
    assert!(matches!(h.next_reply(), Event::Ready { id: 1, .. }));

    h.send(&start(2));
    h.capture.feed(&[0.2; 800]);
    h.send(&start(3));
    assert_eq!(error_of(h.next_reply()), (Some(3), ErrorCode::Busy));
    h.capture.feed(&[0.2; 800]);
    h.send(&Command::Stop { id: 4 });

    assert!(matches!(
        h.next_reply(),
        Event::Transcript {
            id: 4,
            audio_ms: 100,
            ..
        }
    ));
    assert_eq!(h.capture.0.lock().unwrap().starts.len(), 1);
}

#[test]
fn cancel_then_stop_returns_an_error_and_no_transcript() {
    let mut h = Harness::new();
    h.send(&load(1));
    assert!(matches!(h.next_reply(), Event::Ready { .. }));
    h.send(&start(2));
    h.capture.feed(&[0.3; 1600]);

    h.send(&Command::Cancel { id: 3 });
    h.send(&Command::Stop { id: 4 });

    assert_eq!(error_of(h.next_reply()), (Some(4), ErrorCode::Internal));
    let (outcome, rest, _) = h.finish();
    assert_eq!(outcome, Outcome::Clean);
    assert!(!rest.iter().any(|e| matches!(e, Event::Transcript { .. })));
}

#[test]
fn end_of_input_stops_recording_and_exits_cleanly() {
    let h = Harness::new();
    h.send(&start(1));
    let capture = h.capture.clone();
    thread::sleep(Duration::from_millis(30));

    let (outcome, _, _) = h.finish();

    assert_eq!(outcome, Outcome::Clean);
    assert_eq!(outcome.exit_code(), 0);
    assert!(capture.0.lock().unwrap().stops >= 1);
}

#[test]
fn shutdown_exits_cleanly_without_waiting_for_input_to_close() {
    let h = Harness::new();

    h.send(&Command::Shutdown { id: 1 });
    let outcome = h.handle.join().unwrap().unwrap();

    assert_eq!(outcome, Outcome::Clean);
}

#[test]
fn stderr_never_receives_samples_or_transcript_text() {
    let mut h = Harness::new();
    h.send(&load(1));
    assert!(matches!(h.next_reply(), Event::Ready { .. }));
    h.send(&start(2));
    h.capture.feed(&[0.123456; 1600]);
    h.send(&Command::Stop { id: 3 });
    assert!(matches!(h.next_reply(), Event::Transcript { .. }));

    let (_, _, log) = h.finish();

    assert!(log.contains("recording started"), "log was: {log}");
    assert!(!log.contains("0.1234"), "log was: {log}");
    assert!(!log.contains(TEXT), "log was: {log}");
}

#[test]
fn level_events_follow_the_input_while_recording() {
    let mut h = Harness::new();
    h.send(&start(1));
    h.capture.feed(&[0.5; 160]);

    let level = loop {
        if let Event::Level { rms } = h.next_event() {
            if rms > 0.0 {
                break rms;
            }
        }
    };

    assert!((level - 0.5).abs() < 1e-3, "level was {level}");
}

#[test]
fn a_recogniser_panic_becomes_internal_and_ends_with_a_failure_code() {
    let mut h = Harness::with(Options {
        panic_on_transcribe: true,
        ..Options::default()
    });
    h.send(&load(1));
    assert!(matches!(h.next_reply(), Event::Ready { .. }));
    h.send(&start(2));
    h.capture.feed(&[0.1; 160]);
    h.send(&Command::Stop { id: 3 });

    assert_eq!(error_of(h.next_reply()), (Some(3), ErrorCode::Internal));
    let outcome = h.handle.join().unwrap().unwrap();
    assert_eq!(outcome, Outcome::EngineCrashed);
    assert_eq!(outcome.exit_code(), 1);
}

#[test]
fn a_failed_load_reports_the_engines_code_with_the_commands_id() {
    let mut h = Harness::with(Options {
        engine_error: Some(EngineError::new(ErrorCode::ModelMissing, "no model")),
        ..Options::default()
    });

    h.send(&load(4));

    assert_eq!(error_of(h.next_reply()), (Some(4), ErrorCode::ModelMissing));
}

#[test]
fn a_microphone_that_cannot_open_is_reported_and_leaves_nothing_recording() {
    let capture = FakeCapture::default();
    capture.0.lock().unwrap().start_error = Some(capture_error(ErrorCode::MicUnavailable));
    let mut h = Harness::with(Options {
        capture,
        ..Options::default()
    });

    h.send(&start(1));
    h.send(&Command::Stop { id: 2 });

    assert_eq!(
        error_of(h.next_reply()),
        (Some(1), ErrorCode::MicUnavailable)
    );
    assert_eq!(error_of(h.next_reply()), (Some(2), ErrorCode::Internal));
}

#[test]
fn a_disconnected_microphone_is_reported_live_and_again_on_stop() {
    let capture = FakeCapture::default();
    capture.0.lock().unwrap().drain_error = Some(capture_error(ErrorCode::MicDisconnected));
    let mut h = Harness::with(Options {
        capture,
        ..Options::default()
    });

    h.send(&start(1));
    assert_eq!(error_of(h.next_reply()), (None, ErrorCode::MicDisconnected));
    h.send(&Command::Stop { id: 2 });

    assert_eq!(
        error_of(h.next_reply()),
        (Some(2), ErrorCode::MicDisconnected)
    );
}

#[test]
fn a_microphone_that_only_delivers_zeros_is_reported_as_silent() {
    let mut h = Harness::new();
    h.send(&start(1));
    h.capture.feed(&[0.0; 16_000]);

    assert_eq!(error_of(h.next_reply()), (None, ErrorCode::MicSilent));
    h.send(&Command::Stop { id: 2 });

    assert_eq!(error_of(h.next_reply()), (Some(2), ErrorCode::MicSilent));
    assert!(h.transcribed.lock().unwrap().is_empty());
}

#[test]
fn devices_are_listed_with_the_commands_id() {
    let capture = FakeCapture::default();
    let device = DeviceInfo {
        id: "wasapi:mic".to_owned(),
        name: "Mic".to_owned(),
        is_default: true,
    };
    capture.0.lock().unwrap().devices = vec![device.clone()];
    let mut h = Harness::with(Options {
        capture,
        ..Options::default()
    });

    h.send(&Command::Devices { id: 5 });

    assert_eq!(
        h.next_reply(),
        Event::Devices {
            id: 5,
            list: vec![device]
        }
    );
}

#[test]
fn a_malformed_line_is_reported_without_ending_the_loop() {
    let mut h = Harness::new();

    h.send_raw("not json\n");
    h.send(&Command::Stop { id: 2 });

    assert_eq!(error_of(h.next_reply()), (None, ErrorCode::Internal));
    assert_eq!(error_of(h.next_reply()), (Some(2), ErrorCode::Internal));
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_owned()).collect()
}

#[test]
fn threads_default_to_two_and_accept_both_argument_spellings() {
    assert_eq!(parse_args(args(&[])), Ok(2));
    assert_eq!(parse_args(args(&["--num-threads=4"])), Ok(4));
    assert_eq!(parse_args(args(&["--num-threads", "3"])), Ok(3));
}

#[test]
fn a_bad_thread_count_or_argument_is_refused() {
    assert_eq!(
        parse_args(args(&["--num-threads=abc"])),
        Err(ArgError::BadThreads("abc".to_owned()))
    );
    assert_eq!(
        parse_args(args(&["--num-threads=0"])),
        Err(ArgError::BadThreads("0".to_owned()))
    );
    assert_eq!(
        parse_args(args(&["--num-threads"])),
        Err(ArgError::MissingValue)
    );
    assert_eq!(
        parse_args(args(&["--verbose"])),
        Err(ArgError::Unknown("--verbose".to_owned()))
    );
}
