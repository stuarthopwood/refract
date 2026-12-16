use std::io::{self, BufReader, Read};
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::thread::{self, JoinHandle};

use super::*;
use crate::capture::CaptureError;
use crate::engine::{LoadInfo, Transcript};
use crate::protocol::{decode_line, encode_line, encode_pcm16, DeviceInfo, AUDIO_CHUNK_BYTES};

const TIMEOUT: Duration = Duration::from_secs(5);
const LOUD: f32 = 0.5;
/// What `LOUD` becomes as little-endian PCM16.
const LOUD_PCM: i16 = 16_384;

#[derive(Clone, Default)]
struct FakeCapture(Arc<Mutex<Vec<f32>>>);

impl FakeCapture {
    fn feed(&self, samples: &[f32]) {
        self.0.lock().unwrap().extend_from_slice(samples);
    }
}

impl Capture for FakeCapture {
    fn start(&mut self, _: Option<&str>) -> Result<(), CaptureError> {
        Ok(())
    }

    fn drain(&mut self) -> Result<Vec<f32>, CaptureError> {
        Ok(std::mem::take(&mut *self.0.lock().unwrap()))
    }

    fn stop(&mut self) -> Vec<f32> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }

    fn devices(&mut self) -> Result<Vec<DeviceInfo>, CaptureError> {
        Ok(Vec::new())
    }
}

/// Counts what it is asked to transcribe, so a test can prove the recogniser was left alone.
struct FakeRecognizer(Arc<Mutex<usize>>);

impl Recognizer for FakeRecognizer {
    fn load(&mut self, _: &Path, _: u32) -> Result<LoadInfo, EngineError> {
        Ok(LoadInfo { load_ms: 1 })
    }

    fn transcribe(&mut self, _: &[f32]) -> Result<Transcript, EngineError> {
        *self.0.lock().unwrap() += 1;
        Ok(Transcript {
            text: "words".to_owned(),
            infer_ms: 1,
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
    capture: FakeCapture,
    transcribed: Arc<Mutex<usize>>,
    handle: JoinHandle<io::Result<Outcome>>,
}

impl Rig {
    fn new() -> Self {
        let (commands, chunks) = channel();
        let stdout = SharedBuf::default();
        let capture = FakeCapture::default();
        let transcribed = Arc::new(Mutex::new(0));
        let settings = Settings {
            default_threads: 2,
            level_interval: Duration::from_millis(10),
        };
        let handle = thread::spawn({
            let (stdout, capture, calls) = (stdout.clone(), capture.clone(), transcribed.clone());
            move || {
                run(
                    settings,
                    move || Ok(FakeRecognizer(calls)),
                    capture,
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
            capture,
            transcribed,
            handle,
        }
    }

    fn send(&self, command: &Command) {
        let line = encode_line(command).unwrap().into_bytes();
        self.commands.as_ref().unwrap().send(line).unwrap();
    }

    fn start(&self, id: u64, capture: CaptureMode) {
        self.send(&Command::Start {
            id,
            device_id: None,
            capture,
        });
    }

    fn next_reply(&mut self) -> Event {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let bytes = self.stdout.0.lock().unwrap().clone();
            let rest = &bytes[self.consumed..];
            if let Some(end) = rest.iter().position(|b| *b == b'\n') {
                self.consumed += end + 1;
                let event = decode_line(std::str::from_utf8(&rest[..end]).unwrap()).unwrap();
                if !matches!(event, Event::Level { .. }) {
                    return event;
                }
                continue;
            }
            assert!(Instant::now() < deadline, "no event within {TIMEOUT:?}");
            thread::sleep(Duration::from_millis(2));
        }
    }

    /// Replies up to and including the first one that closes a `stop`.
    fn replies_until(&mut self, done: impl Fn(&Event) -> bool) -> Vec<Event> {
        let mut replies = Vec::new();
        loop {
            let event = self.next_reply();
            let finished = done(&event);
            replies.push(event);
            if finished {
                return replies;
            }
        }
    }

    fn close(mut self) -> Vec<Event> {
        drop(self.commands.take());
        self.handle.join().unwrap().unwrap();
        let mut rest = Vec::new();
        loop {
            let bytes = self.stdout.0.lock().unwrap().clone();
            let tail = &bytes[self.consumed..];
            let Some(end) = tail.iter().position(|b| *b == b'\n') else {
                return rest;
            };
            self.consumed += end + 1;
            let event = decode_line(std::str::from_utf8(&tail[..end]).unwrap()).unwrap();
            if !matches!(event, Event::Level { .. }) {
                rest.push(event);
            }
        }
    }
}

#[test]
fn an_audio_take_returns_the_clip_in_ordered_chunks_and_leaves_the_recogniser_alone() {
    let mut rig = Rig::new();
    rig.start(1, CaptureMode::Audio);
    // Three chunks: two full ones and a short tail.
    let samples = 2 * (AUDIO_CHUNK_BYTES / 2) + 1_000;
    rig.capture.feed(&vec![LOUD; samples]);
    rig.send(&Command::Stop { id: 2 });

    let replies = rig.replies_until(|e| matches!(e, Event::AudioEnd { .. }));

    let mut heard = Vec::new();
    for (expected_seq, event) in replies[..replies.len() - 1].iter().enumerate() {
        let Event::AudioChunk { id, seq, pcm } = event else {
            panic!("expected an audio chunk, got {event:?}");
        };
        assert_eq!((*id, *seq), (2, expected_seq as u32));
        let chunk = crate::protocol::decode_pcm16(pcm).unwrap();
        assert!(chunk.len() * 2 <= AUDIO_CHUNK_BYTES);
        heard.extend(chunk);
    }
    assert_eq!(heard, vec![LOUD_PCM; samples]);
    assert_eq!(
        replies.last(),
        Some(&Event::AudioEnd {
            id: 2,
            seconds: samples as f64 / 16_000.0
        })
    );
    assert_eq!(*rig.transcribed.lock().unwrap(), 0);
    assert!(rig.close().is_empty());
}

#[test]
fn a_transcribing_take_sends_a_transcript_and_no_audio() {
    let mut rig = Rig::new();
    rig.send(&Command::Load {
        id: 1,
        model_dir: "models".to_owned(),
        threads: 1,
    });
    assert!(matches!(rig.next_reply(), Event::Ready { id: 1, .. }));
    rig.start(2, CaptureMode::Transcribe);
    rig.capture.feed(&[LOUD; 3_200]);
    rig.send(&Command::Stop { id: 3 });

    let replies = rig.replies_until(|e| matches!(e, Event::Transcript { .. }));
    let after = rig.close();

    let audio = |e: &&Event| matches!(e, Event::AudioChunk { .. } | Event::AudioEnd { .. });
    assert_eq!(replies.iter().filter(audio).count(), 0);
    assert_eq!(after.iter().filter(audio).count(), 0);
}

#[test]
fn play_audio_is_refused_while_recording() {
    let mut rig = Rig::new();
    rig.start(1, CaptureMode::Transcribe);
    rig.send(&Command::PlayAudio {
        id: 2,
        reply_id: "r".to_owned(),
        index: 0,
        sample_rate: 24_000,
        seq: 0,
        last: true,
        pcm: encode_pcm16(&[0; 8]),
    });

    assert!(matches!(
        rig.next_reply(),
        Event::Error {
            id: Some(2),
            code: ErrorCode::Busy,
            ..
        }
    ));
}
