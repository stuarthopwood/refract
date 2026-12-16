//! Live audio over the protocol (version 4): the microphone as 40 ms PCM16 chunks for the app's
//! Gemini Live session, and PCM16 playback on the shared `Output`. A child of `session` so it can
//! drive the session's capture, speech output and stdout without widening their visibility.

use std::io;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;

use super::Session;
use crate::capture::Capture;
use crate::playback::Output;
use crate::protocol::{Command, ErrorCode, Event};
use crate::resample::TARGET_RATE;
use crate::speak::Speech;
use crate::PROTOCOL_VERSION;

/// Samples in one `captureChunk`: 40 ms at 16 kHz.
pub(super) const CHUNK_SAMPLES: usize = TARGET_RATE as usize / 25;
const CHUNK_INTERVAL: Duration = Duration::from_millis(40);
/// The rate `playPcm` audio arrives at.
pub(super) const PLAY_RATE: u32 = 24_000;

pub(super) type Failure = (ErrorCode, String);

struct Stream {
    id: u64,
    seq: u64,
    /// Samples drained from the device that do not yet fill a chunk.
    pending: Vec<f32>,
    next_pump: Instant,
}

struct Block {
    generation: u64,
    samples: Vec<f32>,
}

/// Plays queued blocks on its own thread: `Output::push` blocks while the buffer is full, and the
/// command loop must stay free to take `playStop`.
struct Player {
    output: Arc<dyn Output>,
    blocks: Option<Sender<Block>>,
    /// Bumped by `playStop`; blocks queued under an older value are skipped.
    generation: Arc<AtomicU64>,
    failure: Arc<Mutex<Option<Failure>>>,
    thread: Option<JoinHandle<()>>,
}

impl Player {
    fn new(output: Arc<dyn Output>) -> io::Result<Self> {
        let (blocks, queue) = mpsc::channel::<Block>();
        let generation = Arc::new(AtomicU64::new(0));
        let failure = Arc::new(Mutex::new(None));
        let thread = thread::Builder::new()
            .name("live-playback".to_owned())
            .spawn({
                let output = Arc::clone(&output);
                let generation = Arc::clone(&generation);
                let failure = Arc::clone(&failure);
                move || {
                    for block in queue {
                        if block.generation != generation.load(Ordering::Acquire) {
                            continue;
                        }
                        let pushed = output.push(&block.samples);
                        // A `playStop` that landed between the check and the push cannot be undone
                        // by the push itself, so the stale audio is cleared again here.
                        if block.generation != generation.load(Ordering::Acquire) {
                            output.clear();
                        }
                        if let Err(e) = pushed {
                            *failure.lock().unwrap_or_else(PoisonError::into_inner) =
                                Some((e.code, e.message));
                        }
                    }
                }
            })?;
        Ok(Self {
            output,
            blocks: Some(blocks),
            generation,
            failure,
            thread: Some(thread),
        })
    }

    fn stop(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
        // Releases a push blocked on a full buffer as well as dropping what is queued.
        self.output.clear();
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        self.stop();
        self.blocks = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The version 4 state the session carries: at most one capture stream and one player.
#[derive(Default)]
pub(super) struct Live {
    stream: Option<Stream>,
    player: Option<Player>,
}

impl Live {
    pub(super) fn capturing(&self) -> bool {
        self.stream.is_some()
    }

    /// When the next chunk is due, while a stream is open.
    pub(super) fn next_pump(&self) -> Option<Instant> {
        self.stream.as_ref().map(|s| s.next_pump)
    }

    pub(super) fn start(
        &mut self,
        id: u64,
        capture: &mut impl Capture,
        now: Instant,
    ) -> Result<(), Failure> {
        capture.start(None).map_err(|e| (e.code, e.message))?;
        self.stream = Some(Stream {
            id,
            seq: 0,
            pending: Vec::new(),
            next_pump: now + CHUNK_INTERVAL,
        });
        Ok(())
    }

    /// Drains the device and returns every whole chunk, once the interval has passed. A device
    /// that went away ends the stream with one error instead.
    pub(super) fn pump(&mut self, capture: &mut impl Capture, now: Instant) -> Vec<Event> {
        let Some(stream) = self.stream.as_mut().filter(|s| now >= s.next_pump) else {
            return Vec::new();
        };
        stream.next_pump = now + CHUNK_INTERVAL;
        match capture.drain() {
            Ok(samples) => {
                stream.pending.extend_from_slice(&samples);
                let mut events = Vec::new();
                while stream.pending.len() >= CHUNK_SAMPLES {
                    let chunk: Vec<f32> = stream.pending.drain(..CHUNK_SAMPLES).collect();
                    events.push(Event::CaptureChunk {
                        id: stream.id,
                        seq: stream.seq,
                        pcm: encode_pcm16(&chunk),
                    });
                    stream.seq += 1;
                }
                events
            }
            Err(e) => {
                let id = stream.id;
                self.stream = None;
                capture.stop();
                vec![Event::Error {
                    id: Some(id),
                    code: e.code,
                    message: e.message,
                }]
            }
        }
    }

    /// Releases the device if this stream holds it, and answers `id`. Safe with no stream open,
    /// so an app that stops after a disconnect error still gets its `captureStreamStopped`;
    /// it never touches a dictation recording.
    pub(super) fn stop(&mut self, id: u64, capture: &mut impl Capture) -> Event {
        if self.stream.take().is_some() {
            capture.stop();
        }
        Event::CaptureStreamStopped { id }
    }

    /// Queues `pcm` (base64 PCM16 at 24 kHz) for playback on `output`.
    pub(super) fn play(
        &mut self,
        pcm: &str,
        output: Option<Arc<dyn Output>>,
    ) -> Result<(), Failure> {
        let samples = decode_pcm16(pcm).map_err(|m| (ErrorCode::Internal, m))?;
        let output = output.ok_or_else(|| {
            (
                ErrorCode::AudioOutputUnavailable,
                "no audio output is available".to_owned(),
            )
        })?;
        output.open(PLAY_RATE).map_err(|e| (e.code, e.message))?;
        if self.player.is_none() {
            let player = Player::new(output)
                .map_err(|e| (ErrorCode::Internal, format!("cannot start playback: {e}")))?;
            self.player = Some(player);
        }
        let player = self.player.as_ref().expect("player created above");
        let block = Block {
            generation: player.generation.load(Ordering::Acquire),
            samples,
        };
        match player.blocks.as_ref().map(|tx| tx.send(block)) {
            Some(Ok(())) => Ok(()),
            _ => Err((ErrorCode::Internal, "playback has stopped".to_owned())),
        }
    }

    pub(super) fn play_stop(&self) {
        if let Some(player) = &self.player {
            player.stop();
        }
    }

    /// A failure the playback thread hit since the last call.
    pub(super) fn take_playback_failure(&self) -> Option<Failure> {
        let player = self.player.as_ref()?;
        player
            .failure
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }
}

pub(super) fn encode_pcm16(samples: &[f32]) -> String {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for sample in samples {
        let value = (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16;
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    STANDARD.encode(bytes)
}

pub(super) fn decode_pcm16(text: &str) -> Result<Vec<f32>, String> {
    let bytes = STANDARD
        .decode(text)
        .map_err(|e| format!("playPcm audio is not base64: {e}"))?;
    if bytes.len() % 2 != 0 {
        return Err("playPcm audio is not whole 16-bit samples".to_owned());
    }
    Ok(bytes
        .chunks_exact(2)
        .map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32768.0)
        .collect())
}

impl<C: Capture, O: io::Write, L: io::Write> Session<C, O, L> {
    /// True while a recording or a capture stream needs the loop to wake on a timer.
    pub(super) fn polling(&self) -> bool {
        self.recording.is_some() || self.live.capturing()
    }

    /// The earliest timer the loop must wake for.
    pub(super) fn next_wake(&self) -> Instant {
        let recording = self.recording.is_some().then_some(self.next_level);
        [recording, self.live.next_pump()]
            .into_iter()
            .flatten()
            .min()
            .unwrap_or(self.next_level)
    }

    pub(super) fn live_pump(&mut self) -> io::Result<()> {
        for event in self.live.pump(&mut self.capture, Instant::now()) {
            self.emit_at(&event, PROTOCOL_VERSION)?;
        }
        Ok(())
    }

    pub(super) fn live_command(&mut self, command: Command) -> io::Result<()> {
        if let Some((code, message)) = self.live.take_playback_failure() {
            self.error(None, code, message)?;
        }
        let id = command.id();
        match command {
            Command::Hello => self.emit_at(
                &Event::Hello {
                    version: PROTOCOL_VERSION,
                },
                PROTOCOL_VERSION,
            ),
            Command::CaptureStream { .. } if self.recording.is_some() || self.live.capturing() => {
                self.error(
                    Some(id),
                    ErrorCode::Busy,
                    "the microphone is already in use",
                )
            }
            Command::CaptureStream { .. } => {
                match self.live.start(id, &mut self.capture, Instant::now()) {
                    Ok(()) => {
                        self.note("capture stream started");
                        self.emit_at(&Event::CaptureStreaming { id }, PROTOCOL_VERSION)
                    }
                    Err((code, message)) => self.error(Some(id), code, message),
                }
            }
            Command::CaptureStreamStop { .. } => {
                let stopped = self.live.stop(id, &mut self.capture);
                self.note("capture stream stopped");
                self.emit_at(&stopped, PROTOCOL_VERSION)
            }
            Command::PlayPcm { pcm, .. } => {
                let output = self.speech.as_ref().map(Speech::output);
                match self.live.play(&pcm, output) {
                    Ok(()) => Ok(()),
                    Err((code, message)) => self.error(Some(id), code, message),
                }
            }
            Command::PlayStop { .. } => {
                self.live.play_stop();
                Ok(())
            }
            _ => self.error(Some(id), ErrorCode::Internal, "not a live audio command"),
        }
    }
}

#[cfg(test)]
#[path = "live.test.rs"]
mod tests;
