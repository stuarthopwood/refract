use std::io::{self, BufReader, Read};
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::thread::{self, JoinHandle};

use super::*;
use crate::capture::CaptureError;
use crate::engine::{LoadInfo, Transcript};
use crate::engine_tts::{SpeakStats, Synthesizer, TtsLoadInfo};
use crate::playback::{FakeEvent, FakeOutput};
use crate::protocol::{decode_line, encode_line, DeviceInfo, SpeakDoneReason};

const TIMEOUT: Duration = Duration::from_secs(5);

/// Spoken text that makes the fake synthesizer generate until it is told to stop.
const ENDLESS: &str = "endless";

struct FakeCapture;

impl Capture for FakeCapture {
    fn start(&mut self, _: Option<&str>) -> Result<(), CaptureError> {
        Ok(())
    }

    fn drain(&mut self) -> Result<Vec<f32>, CaptureError> {
        Ok(Vec::new())
    }

    fn stop(&mut self) -> Vec<f32> {
        Vec::new()
    }

    fn devices(&mut self) -> Result<Vec<DeviceInfo>, CaptureError> {
        Ok(Vec::new())
    }
}

struct FakeRecognizer {
    loads: Arc<Mutex<u32>>,
}

impl Recognizer for FakeRecognizer {
    fn load(&mut self, _: &Path, _: u32) -> Result<LoadInfo, EngineError> {
        *self.loads.lock().unwrap() += 1;
        Ok(LoadInfo { load_ms: 1 })
    }

    fn transcribe(&mut self, _: &[f32]) -> Result<Transcript, EngineError> {
        Ok(Transcript {
            text: String::new(),
            infer_ms: 0,
        })
    }
}

struct FakeSynth;

impl Synthesizer for FakeSynth {
    fn load(&mut self, _: &Path, _: &Path, _: u32) -> Result<TtsLoadInfo, EngineError> {
        Ok(TtsLoadInfo {
            load_ms: 2,
            sample_rate: 24_000,
        })
    }

    fn speak(
        &mut self,
        text: &str,
        on_chunk: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<SpeakStats, EngineError> {
        let mut stopped = false;
        loop {
            if !on_chunk(&[0.25; 4]) {
                stopped = true;
                break;
            }
            if text != ENDLESS {
                break;
            }
            thread::sleep(Duration::from_millis(2));
        }
        Ok(SpeakStats {
            first_audio_ms: Some(1),
            audio_ms: 10,
            infer_ms: 5,
            stopped,
        })
    }
}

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

struct Rig {
    commands: Option<Sender<Vec<u8>>>,
    stdout: SharedBuf,
    consumed: usize,
    speaker: Arc<FakeOutput>,
    /// Synthesizers constructed so far.
    built: Arc<Mutex<u32>>,
    /// Times the recogniser was asked to load a model.
    recognizer_loads: Arc<Mutex<u32>>,
    handle: JoinHandle<io::Result<Outcome>>,
}

impl Rig {
    fn new() -> Self {
        let (commands, chunks) = channel();
        let stdout = SharedBuf::default();
        let speaker = Arc::new(FakeOutput::default());
        let built = Arc::new(Mutex::new(0));
        let recognizer_loads = Arc::new(Mutex::new(0));
        let settings = Settings {
            default_threads: 2,
            level_interval: Duration::from_millis(10),
        };
        let handle = thread::spawn({
            let stdout = stdout.clone();
            let speaker = Arc::clone(&speaker);
            let built = Arc::clone(&built);
            let loads = Arc::clone(&recognizer_loads);
            move || {
                run_with_speech(
                    settings,
                    move || Ok(FakeRecognizer { loads }),
                    Some(move |emit, note| {
                        Speech::new(
                            move || {
                                *built.lock().unwrap() += 1;
                                Ok(FakeSynth)
                            },
                            speaker,
                            emit,
                            note,
                        )
                    }),
                    FakeCapture,
                    BufReader::new(PipeReader {
                        chunks,
                        current: io::Cursor::new(Vec::new()),
                    }),
                    stdout,
                    io::sink(),
                )
            }
        });
        Self {
            commands: Some(commands),
            stdout,
            consumed: 0,
            speaker,
            built,
            recognizer_loads,
            handle,
        }
    }

    fn send(&self, command: &Command) {
        let line = encode_line(command).unwrap().into_bytes();
        self.commands.as_ref().unwrap().send(line).unwrap();
    }

    /// The next non-`level` line, raw, so a test can read its version.
    fn next_line(&mut self) -> String {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let bytes = self.stdout.0.lock().unwrap().clone();
            let rest = &bytes[self.consumed..];
            if let Some(end) = rest.iter().position(|b| *b == b'\n') {
                self.consumed += end + 1;
                let line = std::str::from_utf8(&rest[..end]).unwrap().to_owned();
                if !matches!(decode_line(&line).unwrap(), Event::Level { .. }) {
                    return line;
                }
                continue;
            }
            assert!(Instant::now() < deadline, "no event within {TIMEOUT:?}");
            thread::sleep(Duration::from_millis(2));
        }
    }

    fn next_event(&mut self) -> Event {
        decode_line(&self.next_line()).unwrap()
    }

    fn send_raw(&self, line: &str) {
        self.commands
            .as_ref()
            .unwrap()
            .send(format!("{line}\n").into_bytes())
            .unwrap();
    }

    fn load_tts(&mut self) {
        self.send(&Command::LoadTts {
            id: 1,
            dir: "m".into(),
            clip: "c.wav".into(),
            threads: 0,
        });
        assert!(matches!(self.next_event(), Event::TtsReady { id: 1, .. }));
    }

    fn speak(&self, id: u64, text: &str) {
        self.send(&Command::Speak {
            id,
            reply_id: "r".into(),
            index: 0,
            text: text.into(),
        });
    }

    fn close(mut self) -> (Outcome, Vec<FakeEvent>) {
        drop(self.commands.take());
        let outcome = self.handle.join().unwrap().unwrap();
        (outcome, self.speaker.events())
    }
}

#[test]
fn speak_works_without_the_recogniser_ever_loading() {
    let mut rig = Rig::new();
    rig.load_tts();
    rig.speak(2, "hello");
    assert!(matches!(rig.next_event(), Event::SpeakStarted { .. }));
    assert!(matches!(
        rig.next_event(),
        Event::SpeakDone {
            reason: SpeakDoneReason::Finished,
            ..
        }
    ));
    assert_eq!(*rig.recognizer_loads.lock().unwrap(), 0);
    assert_eq!(*rig.built.lock().unwrap(), 1);
}

#[test]
fn load_without_load_tts_never_constructs_the_synthesizer() {
    let mut rig = Rig::new();
    rig.send(&Command::Load {
        id: 1,
        model_dir: "m".into(),
        threads: 0,
    });
    assert!(matches!(rig.next_event(), Event::Ready { id: 1, .. }));
    assert_eq!(*rig.recognizer_loads.lock().unwrap(), 1);
    let built = Arc::clone(&rig.built);
    rig.close();
    assert_eq!(*built.lock().unwrap(), 0);
}

#[test]
fn start_while_speaking_is_busy_and_does_not_open_the_microphone() {
    let mut rig = Rig::new();
    rig.load_tts();
    rig.speak(2, ENDLESS);
    assert!(matches!(rig.next_event(), Event::SpeakStarted { .. }));
    rig.send(&Command::Start {
        id: 9,
        device_id: None,
        capture: CaptureMode::default(),
    });
    assert!(matches!(
        rig.next_event(),
        Event::Error {
            id: Some(9),
            code: ErrorCode::Busy,
            ..
        }
    ));
    rig.send(&Command::SpeakStop { id: 10 });
    assert!(matches!(
        rig.next_event(),
        Event::SpeakDone {
            reason: SpeakDoneReason::Stopped,
            ..
        }
    ));
    // Once the stop is answered the microphone is free again.
    rig.send(&Command::Start {
        id: 11,
        device_id: None,
        capture: CaptureMode::default(),
    });
    rig.send(&Command::Devices { id: 12 });
    assert!(matches!(rig.next_event(), Event::Devices { id: 12, .. }));
}

#[test]
fn speak_while_recording_is_busy_and_nothing_reaches_the_speaker() {
    let mut rig = Rig::new();
    rig.load_tts();
    rig.send(&Command::Start {
        id: 5,
        device_id: None,
        capture: CaptureMode::default(),
    });
    rig.speak(6, "hello");
    assert!(matches!(
        rig.next_event(),
        Event::Error {
            id: Some(6),
            code: ErrorCode::Busy,
            ..
        }
    ));
    let (_, played) = rig.close();
    assert!(!played.iter().any(|e| matches!(e, FakeEvent::Chunk(_))));
}

#[test]
fn shutdown_mid_speech_exits_clean_with_the_speaker_cleared() {
    let mut rig = Rig::new();
    rig.load_tts();
    rig.speak(2, ENDLESS);
    assert!(matches!(rig.next_event(), Event::SpeakStarted { .. }));
    rig.send(&Command::Shutdown { id: 3 });
    let outcome = rig.handle.join().unwrap().unwrap();
    assert_eq!(outcome, Outcome::Clean);
    assert_eq!(rig.speaker.events().last(), Some(&FakeEvent::Clear));
}

#[test]
fn input_closing_mid_speech_exits_clean_with_the_speaker_cleared() {
    let mut rig = Rig::new();
    rig.load_tts();
    rig.speak(2, ENDLESS);
    assert!(matches!(rig.next_event(), Event::SpeakStarted { .. }));
    let (outcome, played) = rig.close();
    assert_eq!(outcome, Outcome::Clean);
    assert_eq!(played.last(), Some(&FakeEvent::Clear));
}

fn version_of(line: &str) -> u64 {
    let value: serde_json::Value = serde_json::from_str(line).unwrap();
    value["v"].as_u64().unwrap()
}

#[test]
fn speech_events_stay_at_the_newest_version_after_a_version_1_command() {
    let mut rig = Rig::new();
    rig.load_tts();
    rig.speak(2, ENDLESS);
    assert!(matches!(rig.next_event(), Event::SpeakStarted { .. }));
    rig.send_raw(r#"{"v":1,"type":"start","id":9}"#);
    let busy = rig.next_line();
    assert!(matches!(
        decode_line(&busy).unwrap(),
        Event::Error { id: Some(9), .. }
    ));
    assert_eq!(version_of(&busy), 1);
    rig.send_raw(r#"{"v":1,"type":"speakStop","id":10}"#);
    let done = rig.next_line();
    assert!(matches!(
        decode_line(&done).unwrap(),
        Event::SpeakDone {
            reason: SpeakDoneReason::Stopped,
            ..
        }
    ));
    assert_eq!(version_of(&done), u64::from(PROTOCOL_VERSION));
}

#[test]
fn a_speech_worker_that_cannot_start_answers_speech_commands_with_an_error() {
    let input = encode_line(&Command::Speak {
        id: 3,
        reply_id: "r".into(),
        index: 0,
        text: "hello".into(),
    })
    .unwrap();
    let stdout = SharedBuf::default();
    let log = SharedBuf::default();
    let outcome = run_with_speech(
        Settings::default(),
        || {
            Ok(FakeRecognizer {
                loads: Arc::default(),
            })
        },
        Some(|_: Emit, _: Note| -> io::Result<Speech> { Err(io::Error::other("no threads")) }),
        FakeCapture,
        io::Cursor::new(input.into_bytes()),
        stdout.clone(),
        log.clone(),
    )
    .unwrap();
    assert_eq!(outcome, Outcome::Clean);
    let written = String::from_utf8(stdout.0.lock().unwrap().clone()).unwrap();
    assert!(matches!(
        decode_line(written.lines().next().unwrap()).unwrap(),
        Event::Error {
            id: Some(3),
            code: ErrorCode::Internal,
            ..
        }
    ));
    let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("speech worker failed to start"), "{logged}");
}
