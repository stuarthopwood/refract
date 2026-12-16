//! The speech queue: sentences are generated one at a time on a thread of their own and streamed
//! into the `Output`, so the command loop never waits on the model and `speakStop` can cut in
//! while a sentence is still being generated.
//!
//! The synthesizer is built on the worker thread (it is not `Send`) and only when the first
//! `loadTts` arrives, so a session that never speaks never touches the speech model.

use std::collections::VecDeque;
use std::io;
use std::panic::{self, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Instant;

use crate::cloud_audio::{Assembler, AudioSentence, Chunk};
use crate::engine::{elapsed_ms, EngineError};
use crate::engine_tts::{SpeakStats, Synthesizer, TtsLoadInfo};
use crate::playback::Output;
use crate::protocol::{ErrorCode, Event, SpeakDoneReason};

/// Sentences that may wait behind the one being generated; the next one is refused as `busy`.
pub const MAX_QUEUED: usize = 32;

/// Audio handed to the speaker before a sentence reports it has started.
const LEAD_MS: u64 = 50;

/// Delivers an event to the host. Called from the worker thread and from `stop`.
pub type Emit = Arc<dyn Fn(Event) + Send + Sync>;

/// Writes one diagnostic line; callers pass lengths and timings only, never text.
pub type Note = Arc<dyn Fn(&str) + Send + Sync>;

struct Sentence {
    reply_id: String,
    index: u32,
    text: String,
}

enum Job {
    Load {
        id: u64,
        dir: PathBuf,
        clip: PathBuf,
        threads: u32,
    },
    Sentence(Sentence),
    /// A whole sentence of cloud audio, assembled from `playAudio` chunks.
    Audio(AudioSentence),
}

impl Job {
    fn is_sentence(&self) -> bool {
        matches!(self, Job::Sentence(_) | Job::Audio(_))
    }

    /// The reply and index a sentence job reports under; a load has neither.
    fn reply_and_index(&self) -> (&str, u32) {
        match self {
            Job::Sentence(s) => (&s.reply_id, s.index),
            Job::Audio(a) => (&a.reply_id, a.index),
            Job::Load { .. } => ("", 0),
        }
    }
}

#[derive(Default)]
struct State {
    jobs: VecDeque<Job>,
    /// A `loadTts` was accepted and has not failed, so `speak` is worth queueing.
    loaded: bool,
    /// The sentence being generated or draining, if any.
    current: Option<(String, u32)>,
    /// Set by `stop` while a sentence is current; the worker clears it when that sentence ends.
    abort: bool,
    /// The cloud sentence whose chunks are still arriving.
    assembler: Assembler,
    shutdown: bool,
}

struct Shared {
    state: Mutex<State>,
    wake: Condvar,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        // A poisoned lock only means a holder panicked; the queue itself is still consistent.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn aborted(&self) -> bool {
        self.lock().abort
    }

    fn has_queued_sentence(&self) -> bool {
        self.lock().jobs.iter().any(Job::is_sentence)
    }
}

/// Handle to the speech worker. Dropping it silences the output, drops the queue and the model,
/// and joins the thread.
pub struct Speech {
    shared: Arc<Shared>,
    output: Arc<dyn Output>,
    emit: Emit,
    thread: Option<JoinHandle<()>>,
}

impl Speech {
    /// Fails only when the worker thread cannot be spawned, so no command would ever be answered.
    pub fn new<S: Synthesizer + 'static>(
        make: impl FnMut() -> Result<S, EngineError> + Send + 'static,
        output: Arc<dyn Output>,
        emit: Emit,
        note: Note,
    ) -> io::Result<Self> {
        let shared = Arc::new(Shared {
            state: Mutex::new(State::default()),
            wake: Condvar::new(),
        });
        let thread = thread::Builder::new().name("speech".into()).spawn({
            let shared = Arc::clone(&shared);
            let output = Arc::clone(&output);
            let emit = Arc::clone(&emit);
            // Built here, not by the caller, because the synthesizer need not be `Send`.
            move || {
                Worker {
                    make,
                    synth: None,
                    rate: None,
                    shared,
                    output,
                    emit,
                    note,
                }
                .run();
            }
        })?;
        Ok(Self {
            shared,
            output,
            emit,
            thread: Some(thread),
        })
    }

    /// The device the speaker plays on, shared so Live's `livePlay` audio uses it too.
    pub fn output(&self) -> Arc<dyn Output> {
        Arc::clone(&self.output)
    }

    /// Queues the model load; answered by `ttsReady` or an `error` carrying `id`.
    pub fn load(&self, id: u64, dir: PathBuf, clip: PathBuf, threads: u32) {
        let mut state = self.shared.lock();
        state.loaded = true;
        state.jobs.push_back(Job::Load {
            id,
            dir,
            clip,
            threads,
        });
        drop(state);
        self.shared.wake.notify_all();
    }

    /// Queues one sentence. A refusal is an `error` carrying `id`.
    pub fn speak(&self, id: u64, reply_id: String, index: u32, text: String) {
        let refusal = {
            let mut state = self.shared.lock();
            let queued = state.jobs.iter().filter(|job| job.is_sentence()).count();
            if !state.loaded {
                Some((ErrorCode::TtsModelMissing, "the speech model is not loaded"))
            } else if queued >= MAX_QUEUED {
                Some((ErrorCode::Busy, "too many sentences are waiting"))
            } else {
                state.jobs.push_back(Job::Sentence(Sentence {
                    reply_id,
                    index,
                    text,
                }));
                None
            }
        };
        match refusal {
            Some((code, message)) => (self.emit)(Event::Error {
                id: Some(id),
                code,
                message: message.into(),
            }),
            None => self.shared.wake.notify_all(),
        }
    }

    /// Takes one chunk of a cloud-synthesized sentence; the chunk marked `last` queues the whole
    /// sentence, which then plays and ends like a local one. Needs no `loadTts`. The error text is
    /// for the caller's `error` event, which carries the command `id`.
    #[allow(clippy::too_many_arguments)]
    pub fn play_audio(
        &self,
        _id: u64,
        reply_id: String,
        index: u32,
        sample_rate: u32,
        seq: u32,
        last: bool,
        pcm: Vec<i16>,
    ) -> Result<(), String> {
        let mut state = self.shared.lock();
        let chunk = Chunk {
            reply_id,
            index,
            sample_rate,
            seq,
            last,
            pcm,
        };
        let Some(clip) = state.assembler.push(chunk)? else {
            return Ok(());
        };
        if state.jobs.iter().filter(|job| job.is_sentence()).count() >= MAX_QUEUED {
            return Err("too many sentences are waiting".to_owned());
        }
        state.jobs.push_back(Job::Audio(clip));
        drop(state);
        self.shared.wake.notify_all();
        Ok(())
    }

    /// Drops the queued sentences and silences the output. Exactly one `speakDone` with reason
    /// `stopped` answers it: the worker sends it for the sentence in flight, and this method sends
    /// it at once when nothing is in flight.
    pub fn stop(&self) {
        let mut state = self.shared.lock();
        let dropped = state
            .jobs
            .iter()
            .find(|job| job.is_sentence())
            .map(|job| {
                let (reply_id, index) = job.reply_and_index();
                (reply_id.to_owned(), index)
            })
            .or_else(|| {
                let (reply_id, index) = state.assembler.pending()?;
                Some((reply_id.to_owned(), index))
            });
        // A load still owes the host its answer, so only sentences are dropped.
        state.jobs.retain(|job| matches!(job, Job::Load { .. }));
        state.assembler.reset();
        let idle = state.current.is_none();
        if !idle {
            state.abort = true;
        }
        self.output.clear();
        if idle {
            let (reply_id, index) = dropped.unwrap_or_default();
            (self.emit)(stopped_done(reply_id, index, 0, 0));
        }
    }

    /// True while a sentence is generating, playing out, or waiting its turn.
    pub fn is_active(&self) -> bool {
        let state = self.shared.lock();
        state.current.is_some()
            || state.assembler.pending().is_some()
            || state.jobs.iter().any(Job::is_sentence)
    }
}

impl Drop for Speech {
    fn drop(&mut self) {
        {
            let mut state = self.shared.lock();
            state.shutdown = true;
            state.abort = true;
            state.jobs.clear();
        }
        self.output.clear();
        self.shared.wake.notify_all();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn stopped_done(reply_id: String, index: u32, audio_ms: u64, infer_ms: u64) -> Event {
    Event::SpeakDone {
        reply_id,
        index,
        reason: SpeakDoneReason::Stopped,
        audio_ms,
        infer_ms,
    }
}

struct Worker<S, F> {
    make: F,
    synth: Option<S>,
    /// Rate the loaded model produces; `None` until a load succeeds.
    rate: Option<u32>,
    shared: Arc<Shared>,
    output: Arc<dyn Output>,
    emit: Emit,
    note: Note,
}

impl<S: Synthesizer, F: FnMut() -> Result<S, EngineError>> Worker<S, F> {
    fn run(mut self) {
        while let Some(job) = self.next_job() {
            match job {
                Job::Load {
                    id,
                    dir,
                    clip,
                    threads,
                } => self.load(id, &dir, &clip, threads),
                Job::Sentence(sentence) => self.sentence(&sentence),
                Job::Audio(clip) => self.audio(&clip),
            }
        }
    }

    fn next_job(&self) -> Option<Job> {
        let mut state = self.shared.lock();
        loop {
            if state.shutdown {
                return None;
            }
            if let Some(job) = state.jobs.pop_front() {
                // Taken in the same critical section as the pop, so `stop` never sees a sentence
                // that is neither queued nor current.
                if matches!(&job, Job::Sentence(_) | Job::Audio(_)) {
                    let (reply_id, index) = job.reply_and_index();
                    state.current = Some((reply_id.to_owned(), index));
                }
                return Some(job);
            }
            state = self
                .shared
                .wake
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn load(&mut self, id: u64, dir: &std::path::Path, clip: &std::path::Path, threads: u32) {
        let attempt = panic::catch_unwind(AssertUnwindSafe(|| self.try_load(dir, clip, threads)));
        let result = attempt.unwrap_or_else(|_| {
            // A synthesizer that panicked mid-build or mid-load is not trusted again.
            self.synth = None;
            Err(EngineError::internal(
                "the speech engine panicked while loading",
            ))
        });
        match result {
            Ok(info) => {
                self.rate = Some(info.sample_rate);
                self.shared.lock().loaded = true;
                (self.note)(&format!(
                    "speech model loaded in {} ms at {} Hz",
                    info.load_ms, info.sample_rate
                ));
                (self.emit)(Event::TtsReady {
                    id,
                    load_ms: info.load_ms,
                    sample_rate: info.sample_rate,
                });
            }
            Err(error) => {
                self.rate = None;
                self.shared.lock().loaded = false;
                (self.note)(&format!("speech model load failed: {:?}", error.code));
                (self.emit)(Event::Error {
                    id: Some(id),
                    code: error.code,
                    message: error.message,
                });
            }
        }
    }

    fn try_load(
        &mut self,
        dir: &std::path::Path,
        clip: &std::path::Path,
        threads: u32,
    ) -> Result<TtsLoadInfo, EngineError> {
        if self.synth.is_none() {
            self.synth = Some((self.make)()?);
        }
        let synth = self
            .synth
            .as_mut()
            .ok_or_else(|| EngineError::internal("the speech engine was not built"))?;
        let info = synth.load(dir, clip, threads)?;
        // Opened now so a missing speaker is reported by the load, not by the first sentence.
        self.output.open(info.sample_rate)?;
        Ok(info)
    }

    fn sentence(&mut self, sentence: &Sentence) {
        let started = Instant::now();
        // A panic still concludes the sentence, or `current` would stay set and every later
        // `start` would be refused as busy. The synthesizer may be left half-way through a
        // generation, so it is dropped and later sentences report the model as not loaded.
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.generate(sentence, started)))
            .unwrap_or_else(|_| {
                self.synth = None;
                self.rate = None;
                self.shared.lock().loaded = false;
                Err(EngineError::internal("the speech engine panicked"))
            });
        let completed = matches!(&outcome, Ok(stats) if !stats.stopped);
        // The last sentence is not reported finished until the speaker has played it, so the host
        // does not start recording over its tail.
        if completed && !self.shared.has_queued_sentence() {
            self.output.drain();
        }
        self.conclude(
            &sentence.reply_id,
            sentence.index,
            &format!("{} chars", sentence.text.chars().count()),
            outcome,
        );
    }

    fn generate(
        &mut self,
        sentence: &Sentence,
        started: Instant,
    ) -> Result<SpeakStats, EngineError> {
        let not_loaded =
            || EngineError::new(ErrorCode::TtsModelMissing, "the speech model is not loaded");
        let rate = self.rate.ok_or_else(not_loaded)?;
        self.output.open(rate)?;
        let synth = self.synth.as_mut().ok_or_else(not_loaded)?;

        let shared = &self.shared;
        let output = &self.output;
        let emit = &self.emit;
        let mut started_sent = false;
        let mut push_error = None;
        let lead = (u64::from(rate) * LEAD_MS / 1_000) as usize;
        let result = synth.speak(&sentence.text, &mut |chunk| {
            // Checked before the push so no audio is queued once a stop has been asked for.
            if shared.aborted() {
                return false;
            }
            let mut rest = chunk;
            if !started_sent {
                // A first chunk can be longer than the output buffer, and `push` blocks until all
                // of it is buffered; reporting the start only then would lag the speaker by up to
                // the chunk's length.
                let (first, later) = chunk.split_at(lead.min(chunk.len()));
                if let Err(error) = output.push(first) {
                    push_error = Some(error);
                    return false;
                }
                started_sent = true;
                emit(Event::SpeakStarted {
                    reply_id: sentence.reply_id.clone(),
                    index: sentence.index,
                    first_audio_ms: elapsed_ms(started),
                });
                rest = later;
            }
            if rest.is_empty() {
                return true;
            }
            // A stop can land between the lead and the remainder, which would otherwise buffer it.
            if shared.aborted() {
                return false;
            }
            if let Err(error) = output.push(rest) {
                push_error = Some(error);
                return false;
            }
            true
        });
        match push_error {
            Some(error) => Err(error),
            None => result,
        }
    }

    /// Ends the current sentence: exactly one `speakDone`, preceded by an `error` when it failed.
    fn conclude(
        &self,
        reply_id: &str,
        index: u32,
        size: &str,
        outcome: Result<SpeakStats, EngineError>,
    ) {
        let mut state = self.shared.lock();
        let aborted = std::mem::take(&mut state.abort);
        state.current = None;
        let (reason, audio_ms, infer_ms) = match &outcome {
            Ok(stats) if aborted || stats.stopped => {
                (SpeakDoneReason::Stopped, stats.audio_ms, stats.infer_ms)
            }
            Ok(stats) => (SpeakDoneReason::Finished, stats.audio_ms, stats.infer_ms),
            Err(_) if aborted => (SpeakDoneReason::Stopped, 0, 0),
            Err(_) => (SpeakDoneReason::Error, 0, 0),
        };
        if reason == SpeakDoneReason::Stopped {
            // Cleared again here because a push may have slipped in after `stop` cleared.
            self.output.clear();
        }
        if let (SpeakDoneReason::Error, Err(error)) = (reason, &outcome) {
            (self.emit)(Event::Error {
                id: None,
                code: error.code,
                message: error.message.clone(),
            });
        }
        (self.note)(&format!(
            "sentence {index} ({size}): {reason:?}, {audio_ms} ms of audio, {infer_ms} ms to generate",
        ));
        (self.emit)(Event::SpeakDone {
            reply_id: reply_id.to_owned(),
            index,
            reason,
            audio_ms,
            infer_ms,
        });
    }

    fn audio(&mut self, clip: &AudioSentence) {
        let started = Instant::now();
        // A panic still concludes the clip, or `current` would stay set and every later `start`
        // would be refused as busy. There is no model to distrust, so nothing else is reset.
        let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.play_clip(clip, started)))
            .unwrap_or_else(|_| Err(EngineError::internal("the audio playback panicked")));
        let completed = matches!(&outcome, Ok(stats) if !stats.stopped);
        if completed && !self.shared.has_queued_sentence() {
            self.output.drain();
        }
        self.conclude(
            &clip.reply_id,
            clip.index,
            &format!("{} samples", clip.pcm.len()),
            outcome,
        );
    }

    /// Pushes a cloud clip in slices, so a stop lands between them and the first one reports the
    /// start as soon as it is buffered.
    fn play_clip(&self, clip: &AudioSentence, started: Instant) -> Result<SpeakStats, EngineError> {
        let rate = u64::from(clip.sample_rate);
        self.output.open(clip.sample_rate)?;
        let lead = ((rate * LEAD_MS / 1_000) as usize).max(1);
        let step = ((rate / 10) as usize).max(1);
        let mut buffer: Vec<f32> = Vec::with_capacity(step.max(lead));
        let mut first_audio_ms = None;
        let mut offset = 0;
        let mut stopped = false;
        while offset < clip.pcm.len() {
            if self.shared.aborted() {
                stopped = true;
                break;
            }
            let end = (offset + if offset == 0 { lead } else { step }).min(clip.pcm.len());
            buffer.clear();
            buffer.extend(
                clip.pcm[offset..end]
                    .iter()
                    .map(|&s| f32::from(s) / 32_768.0),
            );
            self.output.push(&buffer)?;
            if first_audio_ms.is_none() {
                let elapsed = elapsed_ms(started);
                first_audio_ms = Some(elapsed);
                (self.emit)(Event::SpeakStarted {
                    reply_id: clip.reply_id.clone(),
                    index: clip.index,
                    first_audio_ms: elapsed,
                });
            }
            offset = end;
        }
        Ok(SpeakStats {
            first_audio_ms,
            audio_ms: offset as u64 * 1_000 / rate,
            infer_ms: 0,
            stopped,
        })
    }
}

#[cfg(test)]
#[path = "speak.test.rs"]
mod tests;
