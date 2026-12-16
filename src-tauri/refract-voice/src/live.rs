//! Live audio over the protocol (version 3): the microphone as 40 ms PCM16 `audioChunk`s for the
//! app's Gemini Live session, and PCM16 playback on the shared `Output`, both at once. A child of
//! `session` so it can drive the session's capture, speech output and stdout without widening
//! their visibility.

use std::io;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use super::Session;
use crate::capture::Capture;
use crate::playback::Output;
use crate::protocol::{decode_pcm16, encode_pcm16, Command, ErrorCode, Event};
use crate::resample::TARGET_RATE;
use crate::speak::Speech;
use crate::PROTOCOL_VERSION;

/// Samples in one `audioChunk`: 40 ms at 16 kHz.
pub(super) const CHUNK_SAMPLES: usize = TARGET_RATE as usize / 25;
const CHUNK_INTERVAL: Duration = Duration::from_millis(40);
/// Most playback audio `livePlay` buffers before it answers `busy`, so a fast sender sees
/// backpressure instead of unbounded memory growth or silently dropped speech.
pub(super) const PLAY_QUEUE_CAP: Duration = Duration::from_secs(5);

pub(super) type Failure = (ErrorCode, String);

struct Stream {
    id: u64,
    seq: u32,
    /// Samples drained from the device that do not yet fill a chunk.
    pending: Vec<f32>,
    next_pump: Instant,
    total_samples: u64,
}

impl Stream {
    /// Cuts `pending` into chunks; a shorter final chunk only when `flush` ends the stream.
    fn chunks(&mut self, flush: bool) -> Vec<Event> {
        let mut events = Vec::new();
        while self.pending.len() >= CHUNK_SAMPLES || (flush && !self.pending.is_empty()) {
            let take = self.pending.len().min(CHUNK_SAMPLES);
            let chunk: Vec<i16> = self.pending.drain(..take).map(to_pcm16).collect();
            self.total_samples += chunk.len() as u64;
            events.push(Event::AudioChunk {
                id: self.id,
                seq: self.seq,
                pcm: encode_pcm16(&chunk),
            });
            self.seq += 1;
        }
        events
    }
}

fn to_pcm16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16
}

struct Block {
    generation: u64,
    samples: Vec<f32>,
    length: Duration,
}

/// What is waiting to play. One lock covers the cap check and the flush, so a flush can never
/// leave the counter stale for audio queued after it.
#[derive(Default)]
struct Budget {
    /// Bumped by a flush; blocks queued under an older value are skipped.
    generation: u64,
    queued: Duration,
}

/// Plays queued blocks on its own thread: `Output::push` blocks while the buffer is full, and the
/// command loop must stay free to take `playAudioFlush`.
struct Player {
    output: Arc<dyn Output>,
    blocks: Option<Sender<Block>>,
    budget: Arc<Mutex<Budget>>,
    failure: Arc<Mutex<Option<Failure>>>,
    thread: Option<JoinHandle<()>>,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    // A poisoned lock only means a holder panicked; the counters are still plain data.
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Player {
    fn new(output: Arc<dyn Output>) -> io::Result<Self> {
        let (blocks, queue) = mpsc::channel::<Block>();
        let budget = Arc::new(Mutex::new(Budget::default()));
        let failure = Arc::new(Mutex::new(None));
        let thread = thread::Builder::new()
            .name("live-playback".to_owned())
            .spawn({
                let output = Arc::clone(&output);
                let budget = Arc::clone(&budget);
                let failure = Arc::clone(&failure);
                move || {
                    for block in queue {
                        if block.generation != lock(&budget).generation {
                            continue;
                        }
                        let pushed = output.push(&block.samples);
                        let mut budget = lock(&budget);
                        if block.generation == budget.generation {
                            budget.queued = budget.queued.saturating_sub(block.length);
                        } else {
                            // A flush that landed during the push cannot be undone by the push
                            // itself, so the stale audio is cleared again here.
                            output.clear();
                        }
                        drop(budget);
                        if let Err(e) = pushed {
                            *lock(&failure) = Some((e.code, e.message));
                        }
                    }
                }
            })?;
        Ok(Self {
            output,
            blocks: Some(blocks),
            budget,
            failure,
            thread: Some(thread),
        })
    }

    fn flush(&self) {
        {
            let mut budget = lock(&self.budget);
            budget.generation += 1;
            budget.queued = Duration::ZERO;
        }
        // Releases a push blocked on a full buffer as well as dropping what is buffered.
        self.output.clear();
    }

    fn enqueue(&self, seq: u32, samples: Vec<f32>, sample_rate: u32) -> Result<(), Failure> {
        let length =
            Duration::from_micros(samples.len() as u64 * 1_000_000 / u64::from(sample_rate.max(1)));
        let mut budget = lock(&self.budget);
        // A block longer than the cap is still taken when nothing else waits, or it never could be.
        if !budget.queued.is_zero() && budget.queued + length > PLAY_QUEUE_CAP {
            return Err((
                ErrorCode::Busy,
                format!("live playback is full; audio {seq} was not queued"),
            ));
        }
        let block = Block {
            generation: budget.generation,
            samples,
            length,
        };
        match self.blocks.as_ref().map(|tx| tx.send(block)) {
            Some(Ok(())) => {
                budget.queued += length;
                Ok(())
            }
            _ => Err((ErrorCode::Internal, "playback has stopped".to_owned())),
        }
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        self.flush();
        self.blocks = None;
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The Live state the session carries: at most one capture stream and one player.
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
            total_samples: 0,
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
                stream.chunks(false)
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

    /// Releases the device and returns what was still buffered, then `audioEnd`. Empty when no
    /// stream is open, so it never touches a dictation recording.
    pub(super) fn stop(&mut self, capture: &mut impl Capture) -> Vec<Event> {
        let Some(mut stream) = self.stream.take() else {
            return Vec::new();
        };
        stream.pending.extend(capture.stop());
        let mut events = stream.chunks(true);
        events.push(Event::AudioEnd {
            id: stream.id,
            seconds: stream.total_samples as f64 / f64::from(TARGET_RATE),
        });
        events
    }

    /// Queues `pcm` (base64 PCM16 at `sample_rate`) for playback on `output`.
    pub(super) fn play(
        &mut self,
        seq: u32,
        sample_rate: u32,
        pcm: &str,
        output: Option<Arc<dyn Output>>,
    ) -> Result<(), Failure> {
        let samples = decode_pcm16(pcm)
            .map_err(|m| (ErrorCode::Internal, m))?
            .into_iter()
            .map(|s| f32::from(s) / 32768.0)
            .collect();
        let output = output.ok_or_else(|| {
            (
                ErrorCode::AudioOutputUnavailable,
                "no audio output is available".to_owned(),
            )
        })?;
        output.open(sample_rate).map_err(|e| (e.code, e.message))?;
        if self.player.is_none() {
            let player = Player::new(output)
                .map_err(|e| (ErrorCode::Internal, format!("cannot start playback: {e}")))?;
            self.player = Some(player);
        }
        let player = self.player.as_ref().expect("player created above");
        player.enqueue(seq, samples, sample_rate)
    }

    pub(super) fn flush(&self) {
        if let Some(player) = &self.player {
            player.flush();
        }
    }

    /// A failure the playback thread hit since the last call.
    pub(super) fn take_playback_failure(&self) -> Option<Failure> {
        let player = self.player.as_ref()?;
        lock(&player.failure).take()
    }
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

    /// Ends the capture stream a `stop` addressed: the buffered tail, then `audioEnd`.
    pub(super) fn live_stop(&mut self) -> io::Result<()> {
        for event in self.live.stop(&mut self.capture) {
            self.emit_at(&event, PROTOCOL_VERSION)?;
        }
        self.note("live capture stopped");
        Ok(())
    }

    pub(super) fn live_command(&mut self, command: Command) -> io::Result<()> {
        if let Some((code, message)) = self.live.take_playback_failure() {
            self.error(None, code, message)?;
        }
        let id = command.id();
        match command {
            Command::LiveCaptureStart { .. }
                if self.recording.is_some() || self.live.capturing() =>
            {
                self.error(
                    Some(id),
                    ErrorCode::Busy,
                    "the microphone is already in use",
                )
            }
            Command::LiveCaptureStart { .. } => {
                match self.live.start(id, &mut self.capture, Instant::now()) {
                    Ok(()) => {
                        self.note("live capture started");
                        Ok(())
                    }
                    Err((code, message)) => self.error(Some(id), code, message),
                }
            }
            // The Busy rules for dictation and spoken replies hold except while a Live session
            // is capturing: Live speaks and listens at once.
            Command::LivePlay { .. } if !self.live.capturing() && self.recording.is_some() => {
                self.error(Some(id), ErrorCode::Busy, "a recording is in progress")
            }
            Command::LivePlay { .. }
                if !self.live.capturing()
                    && self.speech.as_ref().is_some_and(Speech::is_active) =>
            {
                self.error(Some(id), ErrorCode::Busy, "speech is playing")
            }
            Command::LivePlay {
                seq,
                sample_rate,
                pcm,
                ..
            } => {
                let output = self.speech.as_ref().map(Speech::output);
                match self.live.play(seq, sample_rate, &pcm, output) {
                    Ok(()) => Ok(()),
                    Err((code, message)) => self.error(Some(id), code, message),
                }
            }
            Command::PlayAudioFlush { .. } => {
                self.live.flush();
                Ok(())
            }
            _ => self.error(Some(id), ErrorCode::Internal, "not a live audio command"),
        }
    }
}

#[cfg(test)]
#[path = "live.test.rs"]
mod tests;
