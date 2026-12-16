// The audio seam: capture and playback sit behind `LiveAudio` so the session never touches a
// device, and the chunking rules live in plain, testable types.
use super::clock::BoxFuture;

/// Bytes per PCM16 sample.
const SAMPLE_BYTES: usize = 2;

/// 40 ms of 16 kHz mono PCM16, the size of each microphone frame sent to Gemini.
pub const INPUT_CHUNK_BYTES: usize = 16_000 / 1000 * 40 * SAMPLE_BYTES;

/// 100 ms of 24 kHz mono PCM16, the smallest block handed to playback while a reply streams in.
pub const OUTPUT_BLOCK_BYTES: usize = 24_000 / 1000 * 100 * SAMPLE_BYTES;

/// Largest block handed to one `play` call, so a long reply never reaches the device in one piece.
pub const PLAY_CHUNK_BYTES: usize = 32 * 1024;

/// Why an audio device could not start or play.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioError;

/// Why the speech sidecar cannot serve as the Live audio device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveAudioError {
    /// The sidecar predates the Live commands; `required` is the protocol version they need.
    SidecarTooOld { required: u32 },
    /// The sidecar could not be reached to ask.
    Unreachable(String),
}

/// Microphone capture (16 kHz mono PCM16) and speaker playback (24 kHz mono PCM16).
pub trait LiveAudio: Send + Sync {
    /// Opens the microphone.
    fn start_capture(&self) -> BoxFuture<'_, Result<(), AudioError>>;
    /// The next captured block, or `None` once capture has ended.
    fn next_chunk(&self) -> BoxFuture<'_, Option<Vec<u8>>>;
    /// Queues PCM16 for playback.
    fn play(&self, pcm: Vec<u8>) -> BoxFuture<'_, Result<(), AudioError>>;
    /// Drops everything queued for playback; a barge-in uses it.
    fn flush_playback(&self) -> BoxFuture<'_, ()>;
    /// Releases the microphone and stops playback.
    fn stop(&self) -> BoxFuture<'_, ()>;
}

/// Regroups arbitrary capture blocks into fixed-size frames.
#[derive(Debug, Default)]
pub struct InputChunker {
    pending: Vec<u8>,
}

impl InputChunker {
    /// An empty chunker.
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds captured bytes and returns every complete frame now available.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        self.pending.extend_from_slice(bytes);
        let whole = self.pending.len() / INPUT_CHUNK_BYTES * INPUT_CHUNK_BYTES;
        let rest = self.pending.split_off(whole);
        let ready = std::mem::replace(&mut self.pending, rest);
        ready
            .chunks_exact(INPUT_CHUNK_BYTES)
            .map(<[u8]>::to_vec)
            .collect()
    }

    /// Bytes waiting for a full frame.
    pub fn pending_len(&self) -> usize {
        self.pending.len()
    }
}

/// Joins reply audio into playback blocks and never splits a sample.
#[derive(Debug, Default)]
pub struct OutputBuffer {
    pending: Vec<u8>,
}

impl OutputBuffer {
    /// An empty buffer.
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds reply bytes and returns a block once enough audio has gathered.
    pub fn push(&mut self, bytes: &[u8]) -> Option<Vec<u8>> {
        self.pending.extend_from_slice(bytes);
        if self.pending.len() < OUTPUT_BLOCK_BYTES {
            return None;
        }
        let whole = self.pending.len() / SAMPLE_BYTES * SAMPLE_BYTES;
        let rest = self.pending.split_off(whole);
        Some(std::mem::replace(&mut self.pending, rest))
    }

    /// The final partial block of a turn, dropping a dangling half sample.
    pub fn finish(&mut self) -> Option<Vec<u8>> {
        let whole = self.pending.len() / SAMPLE_BYTES * SAMPLE_BYTES;
        self.pending.truncate(whole);
        let block = std::mem::take(&mut self.pending);
        (!block.is_empty()).then_some(block)
    }

    /// Discards buffered audio when the user talks over the reply.
    pub fn clear(&mut self) {
        self.pending.clear();
    }
}

#[cfg(test)]
pub use fake::FakeAudio;

#[cfg(test)]
mod fake {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    use tokio::sync::Notify;

    use super::{AudioError, BoxFuture, LiveAudio};

    #[derive(Default)]
    struct State {
        capture: VecDeque<Vec<u8>>,
        fail_start: bool,
        fail_play: bool,
        hold_open: bool,
        hang_stop: bool,
        hold_play: bool,
        capturing: bool,
        played: Vec<Vec<u8>>,
        flushes: usize,
        stops: usize,
    }

    /// A scripted audio device; clones share state so a test keeps a handle after the session owns one.
    #[derive(Clone, Default)]
    pub struct FakeAudio {
        state: Arc<Mutex<State>>,
        wake: Arc<Notify>,
        release_play: Arc<Notify>,
    }

    impl FakeAudio {
        /// A device with an empty microphone.
        pub fn new() -> Self {
            Self::default()
        }

        /// Queues a captured block; capture ends once the queue is empty.
        pub fn push_capture(&self, bytes: Vec<u8>) {
            self.state.lock().unwrap().capture.push_back(bytes);
            self.wake.notify_one();
        }

        /// Makes `start_capture` fail.
        pub fn fail_start(&self) {
            self.state.lock().unwrap().fail_start = true;
        }

        /// Makes `play` fail.
        pub fn fail_play(&self) {
            self.state.lock().unwrap().fail_play = true;
        }

        /// Keeps capture open with an empty queue, so a test can speak later.
        pub fn hold_capture_open(&self) {
            self.state.lock().unwrap().hold_open = true;
        }

        /// Makes `stop` record the call and then never finish.
        pub fn hang_stop(&self) {
            self.state.lock().unwrap().hang_stop = true;
        }

        /// Makes `play` wait, like a device that never drains, until `release_play`.
        pub fn hold_play(&self) {
            self.state.lock().unwrap().hold_play = true;
        }

        /// Lets held and later `play` calls through.
        pub fn release_play(&self) {
            self.state.lock().unwrap().hold_play = false;
            self.release_play.notify_waiters();
        }

        /// Whether the microphone is open.
        pub fn is_capturing(&self) -> bool {
            self.state.lock().unwrap().capturing
        }

        /// Every block passed to `play`, in order.
        pub fn played(&self) -> Vec<Vec<u8>> {
            self.state.lock().unwrap().played.clone()
        }

        /// How many times playback was flushed.
        pub fn flushes(&self) -> usize {
            self.state.lock().unwrap().flushes
        }

        /// How many times `stop` ran.
        pub fn stops(&self) -> usize {
            self.state.lock().unwrap().stops
        }
    }

    impl LiveAudio for FakeAudio {
        fn start_capture(&self) -> BoxFuture<'_, Result<(), AudioError>> {
            Box::pin(async move {
                let mut state = self.state.lock().unwrap();
                if state.fail_start {
                    return Err(AudioError);
                }
                state.capturing = true;
                Ok(())
            })
        }

        fn next_chunk(&self) -> BoxFuture<'_, Option<Vec<u8>>> {
            Box::pin(async move {
                loop {
                    {
                        let mut state = self.state.lock().unwrap();
                        if !state.capturing {
                            return None;
                        }
                        if let Some(next) = state.capture.pop_front() {
                            return Some(next);
                        }
                        if !state.hold_open {
                            state.capturing = false;
                            return None;
                        }
                    }
                    self.wake.notified().await;
                }
            })
        }

        fn play(&self, pcm: Vec<u8>) -> BoxFuture<'_, Result<(), AudioError>> {
            Box::pin(async move {
                loop {
                    let released = self.release_play.notified();
                    if !self.state.lock().unwrap().hold_play {
                        break;
                    }
                    released.await;
                }
                let mut state = self.state.lock().unwrap();
                if state.fail_play {
                    return Err(AudioError);
                }
                state.played.push(pcm);
                Ok(())
            })
        }

        fn flush_playback(&self) -> BoxFuture<'_, ()> {
            Box::pin(async move {
                self.state.lock().unwrap().flushes += 1;
            })
        }

        fn stop(&self) -> BoxFuture<'_, ()> {
            Box::pin(async move {
                let hang = {
                    let mut state = self.state.lock().unwrap();
                    state.capturing = false;
                    state.stops += 1;
                    state.hang_stop
                };
                self.wake.notify_one();
                if hang {
                    std::future::pending::<()>().await;
                }
            })
        }
    }
}

#[cfg(test)]
#[path = "audio.test.rs"]
mod tests;
