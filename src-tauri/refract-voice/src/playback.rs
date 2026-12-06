//! Speaker output behind the `Output` trait, so the speech queue is tested against a fake.
//! `CpalOutput` plays through the default output device (WASAPI shared mode on Windows) from a
//! ring buffer of at most one second. `clear` discards the ring, so a stop does not wait for it.

use std::collections::VecDeque;
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, TryLockError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, Stream, StreamConfig};

use crate::capture::ends_recording;
use crate::engine::EngineError;
use crate::protocol::ErrorCode;
use crate::resample_out::LinearResampler;

/// How much audio the ring holds, in milliseconds. Long enough that the next sentence is being
/// generated well before the speaker drains.
const BUFFER_MS: u64 = 1_000;

/// Extra time `drain` allows beyond the buffered audio before it gives up on a stalled device.
const DRAIN_GRACE: Duration = Duration::from_secs(2);

/// A speaker. Methods take `&self` so `clear` can be called from the session thread while the
/// speech worker is blocked inside `push`.
pub trait Output: Send + Sync {
    /// Opens the device for audio at `sample_rate` (mono `f32`). Cheap when already open at that
    /// rate.
    fn open(&self, sample_rate: u32) -> Result<(), EngineError>;
    /// Queues `samples` for playback, blocking while the buffer is full so generation never runs
    /// more than one buffer ahead of the speaker. Returns early, dropping the rest, if `clear`
    /// is called meanwhile.
    fn push(&self, samples: &[f32]) -> Result<(), EngineError>;
    /// Drops everything buffered and releases any blocked `push`.
    fn clear(&self);
    /// Blocks until everything pushed has been handed to the device, or `clear` is called.
    fn drain(&self);
}

fn unavailable(message: impl Into<String>) -> EngineError {
    EngineError::new(ErrorCode::AudioOutputUnavailable, message)
}

fn output_error(context: &str, error: &cpal::Error) -> EngineError {
    unavailable(format!("{context}: {error}"))
}

#[derive(Default)]
struct RingState {
    buf: VecDeque<f32>,
    /// Bumped by every `clear`, so a `push` that was mid-wait knows its audio is stale.
    epoch: u64,
    failed: bool,
}

/// Mono samples at the device rate, handed from the speech worker to the device callback.
struct Ring {
    state: Mutex<RingState>,
    resampler: Mutex<LinearResampler>,
    changed: Condvar,
    capacity: usize,
    buffer_time: Duration,
}

impl Ring {
    /// `None` when either rate is zero.
    fn new(model_rate: u32, device_rate: u32) -> Option<Self> {
        let resampler = LinearResampler::new(model_rate, device_rate)?;
        let capacity = (u64::from(device_rate) * BUFFER_MS / 1_000).max(1) as usize;
        Some(Self {
            state: Mutex::new(RingState::default()),
            resampler: Mutex::new(resampler),
            changed: Condvar::new(),
            capacity,
            buffer_time: Duration::from_millis(BUFFER_MS),
        })
    }

    fn lock(&self) -> MutexGuard<'_, RingState> {
        // A poisoned lock only means a holder panicked; the samples are still plain data.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.lock().buf.len()
    }

    fn push(&self, chunk: &[f32]) -> Result<(), EngineError> {
        // Read before resampling, so a `clear` that lands while this chunk is converted still
        // marks it stale.
        let epoch = self.lock().epoch;
        let mut converted = Vec::new();
        self.resampler
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .process(chunk, &mut converted);
        let mut state = self.lock();
        let mut rest = converted.as_slice();
        while !rest.is_empty() {
            if state.failed {
                return Err(lost());
            }
            if state.epoch != epoch {
                return Ok(());
            }
            let room = self.capacity - state.buf.len();
            if room == 0 {
                state = self
                    .changed
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner);
                continue;
            }
            let (now, later) = rest.split_at(room.min(rest.len()));
            state.buf.extend(now);
            rest = later;
        }
        Ok(())
    }

    fn clear(&self) {
        let mut state = self.lock();
        state.buf.clear();
        state.epoch += 1;
        // A new stream starts from a fresh interpolation position.
        self.resampler
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .reset();
        drop(state);
        self.changed.notify_all();
    }

    /// Fills `out` with `frames` mono samples, padding with silence when the buffer runs dry,
    /// and returns how many were real audio. Never blocks: the device thread calls this.
    fn take(&self, out: &mut Vec<f32>, frames: usize) -> usize {
        out.clear();
        out.resize(frames, 0.0);
        let mut state = match self.state.try_lock() {
            Ok(state) => state,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(TryLockError::WouldBlock) => return 0,
        };
        let real = frames.min(state.buf.len());
        for (slot, sample) in out.iter_mut().zip(state.buf.drain(..real)) {
            *slot = sample;
        }
        drop(state);
        self.changed.notify_all();
        real
    }

    fn fail(&self) {
        self.lock().failed = true;
        self.changed.notify_all();
    }

    fn has_failed(&self) -> bool {
        self.lock().failed
    }

    fn drain(&self) {
        let state = self.lock();
        let epoch = state.epoch;
        let _ = self
            .changed
            .wait_timeout_while(state, self.buffer_time + DRAIN_GRACE, |s| {
                !s.buf.is_empty() && !s.failed && s.epoch == epoch
            });
    }
}

fn lost() -> EngineError {
    unavailable("the speaker was disconnected")
}

fn build_stream<T>(
    device: &cpal::Device,
    config: StreamConfig,
    ring: &Arc<Ring>,
) -> Result<Stream, cpal::Error>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = usize::from(config.channels);
    let source = Arc::clone(ring);
    let on_error = Arc::clone(ring);
    let mut mono = Vec::new();
    device.build_output_stream(
        config,
        move |data: &mut [T], _| {
            source.take(&mut mono, data.len() / channels);
            for (frame, &sample) in data.chunks_exact_mut(channels).zip(&mono) {
                frame.fill(T::from_sample(sample));
            }
        },
        move |error| {
            if ends_recording(error.kind()) {
                on_error.fail();
            }
        },
        None,
    )
}

/// Builds and starts the stream. Runs on the device thread, which then owns the stream.
fn open_stream(model_rate: u32) -> Result<(Stream, Arc<Ring>), EngineError> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| unavailable("no speaker found"))?;
    let supported = device
        .default_output_config()
        .map_err(|e| output_error("cannot read the speaker format", &e))?;
    let config = supported.config();
    let ring = Ring::new(model_rate, config.sample_rate)
        .map(Arc::new)
        .ok_or_else(|| unavailable("the speaker reports an unusable format"))?;
    let stream = match supported.sample_format() {
        SampleFormat::F32 => build_stream::<f32>(&device, config, &ring),
        SampleFormat::I16 => build_stream::<i16>(&device, config, &ring),
        SampleFormat::I32 => build_stream::<i32>(&device, config, &ring),
        SampleFormat::U16 => build_stream::<u16>(&device, config, &ring),
        SampleFormat::I8 => build_stream::<i8>(&device, config, &ring),
        other => {
            return Err(unavailable(format!(
                "unsupported speaker sample format {other}"
            )))
        }
    }
    .map_err(|e| output_error("cannot open the speaker", &e))?;
    stream
        .play()
        .map_err(|e| output_error("cannot start the speaker", &e))?;
    Ok((stream, ring))
}

/// An open device. The stream lives on its own thread because not every host's stream can move
/// between threads; dropping this stops the device.
struct Playing {
    ring: Arc<Ring>,
    model_rate: u32,
    stop: Option<Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Playing {
    fn start(model_rate: u32) -> Result<Self, EngineError> {
        let (ready_tx, ready_rx) = channel();
        let (stop_tx, stop_rx) = channel::<()>();
        let thread = thread::Builder::new()
            .name("refract-voice-output".into())
            .spawn(move || match open_stream(model_rate) {
                Ok((stream, ring)) => {
                    let _ = ready_tx.send(Ok(ring));
                    // Returns when `Playing` drops its sender.
                    let _ = stop_rx.recv();
                    drop(stream);
                }
                Err(error) => {
                    let _ = ready_tx.send(Err(error));
                }
            })
            .map_err(|e| unavailable(format!("cannot start the speaker thread: {e}")))?;
        let ring = match ready_rx.recv() {
            Ok(Ok(ring)) => ring,
            Ok(Err(error)) => {
                let _ = thread.join();
                return Err(error);
            }
            Err(_) => {
                let _ = thread.join();
                return Err(unavailable("the speaker thread stopped unexpectedly"));
            }
        };
        Ok(Self {
            ring,
            model_rate,
            stop: Some(stop_tx),
            thread: Some(thread),
        })
    }
}

impl Drop for Playing {
    fn drop(&mut self) {
        self.ring.clear();
        drop(self.stop.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// Plays through the default output device.
#[derive(Default)]
pub struct CpalOutput {
    playing: Mutex<Option<Playing>>,
}

impl CpalOutput {
    pub fn new() -> Self {
        Self::default()
    }

    fn ring(&self) -> Option<Arc<Ring>> {
        let playing = self.playing.lock().unwrap_or_else(PoisonError::into_inner);
        playing.as_ref().map(|p| Arc::clone(&p.ring))
    }
}

impl Output for CpalOutput {
    fn open(&self, sample_rate: u32) -> Result<(), EngineError> {
        if sample_rate == 0 {
            return Err(unavailable(
                "the speech model reports an unusable sample rate",
            ));
        }
        let stale = {
            let mut playing = self.playing.lock().unwrap_or_else(PoisonError::into_inner);
            match playing.as_ref() {
                Some(open) if open.model_rate == sample_rate && !open.ring.has_failed() => {
                    return Ok(())
                }
                _ => playing.take(),
            }
        };
        // Closing and opening a device can take a while; `clear` and `push` (a `speakStop`) must
        // not wait behind it, so neither happens under the lock.
        drop(stale);
        let fresh = Playing::start(sample_rate)?;
        let replaced = self
            .playing
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .replace(fresh);
        // Whatever a racing `open` left there is closed after the lock is released.
        drop(replaced);
        Ok(())
    }

    fn push(&self, samples: &[f32]) -> Result<(), EngineError> {
        match self.ring() {
            Some(ring) => ring.push(samples),
            None => Err(unavailable("the speaker is not open")),
        }
    }

    fn clear(&self) {
        if let Some(ring) = self.ring() {
            ring.clear();
        }
    }

    fn drain(&self) {
        if let Some(ring) = self.ring() {
            ring.drain();
        }
    }
}

/// What a `FakeOutput` was asked to do, in order.
#[cfg(test)]
#[derive(Debug, Clone, PartialEq)]
pub enum FakeEvent {
    Open(u32),
    Chunk(Vec<f32>),
    Clear,
    Drain,
}

/// Records every call so speech tests can assert on ordering without an audio device.
#[cfg(test)]
#[derive(Default)]
pub struct FakeOutput {
    events: Mutex<Vec<FakeEvent>>,
    open_error: Mutex<Option<EngineError>>,
}

#[cfg(test)]
impl FakeOutput {
    pub fn failing(error: EngineError) -> Self {
        Self {
            open_error: Mutex::new(Some(error)),
            ..Self::default()
        }
    }

    pub fn events(&self) -> Vec<FakeEvent> {
        self.events.lock().unwrap().clone()
    }

    fn record(&self, event: FakeEvent) {
        self.events.lock().unwrap().push(event);
    }
}

#[cfg(test)]
impl Output for FakeOutput {
    fn open(&self, sample_rate: u32) -> Result<(), EngineError> {
        if let Some(error) = self.open_error.lock().unwrap().take() {
            return Err(error);
        }
        self.record(FakeEvent::Open(sample_rate));
        Ok(())
    }

    fn push(&self, samples: &[f32]) -> Result<(), EngineError> {
        self.record(FakeEvent::Chunk(samples.to_vec()));
        Ok(())
    }

    fn clear(&self) {
        self.record(FakeEvent::Clear);
    }

    fn drain(&self) {
        self.record(FakeEvent::Drain);
    }
}

#[cfg(test)]
#[path = "playback.test.rs"]
mod tests;
