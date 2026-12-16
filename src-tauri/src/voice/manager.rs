//! The one-recording-at-a-time state machine behind push-to-talk (ADR 0022). It starts the
//! sidecar on the first recording, enforces the minimum and maximum hold, and stops the sidecar
//! after two idle minutes so a rarely used feature holds no memory.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::mpsc::UnboundedReceiver;
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::error::VoiceError;
use super::events::{EventSink, Outcome, Phase, RecordingInfo, SpeakSink, VoiceEvent};
use super::gemini::live::sidecar_audio::live_route;
use super::sidecar::{SidecarClient, SidecarEvent};
use super::spawn::{Launched, Spawner, SIDECAR_THREADS};
use super::speak::SpeechState;
use super::usage_sink::LocalUsage;
use crate::usage::voice_recorder::VoiceMode;

/// A shorter hold is a key brushed by accident, not speech.
pub const MIN_RECORDING: Duration = Duration::from_millis(300);
/// A held key is cut off here and transcribed as if released.
pub const MAX_RECORDING: Duration = Duration::from_secs(120);
pub const IDLE_SHUTDOWN: Duration = Duration::from_secs(120);
/// How long a sidecar that was told to shut down gets before it is killed.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    /// Loading the model or sending `start`; stop and cancel are noted and applied afterwards.
    Starting,
    Listening,
    Transcribing,
}

pub(super) struct Active {
    seq: u64,
    session_id: String,
    stage: Stage,
    started_at_ms: u64,
    started: Instant,
    stop_requested: bool,
    cancel_requested: bool,
    /// A start failure that arrived before `start` returned.
    early_error: Option<VoiceError>,
    cap: Option<JoinHandle<()>>,
}

impl Active {
    fn info(&self) -> RecordingInfo {
        RecordingInfo {
            session_id: self.session_id.clone(),
            started_at: self.started_at_ms,
            phase: match self.stage {
                Stage::Transcribing => Phase::Transcribing,
                Stage::Starting | Stage::Listening => Phase::Listening,
            },
        }
    }
}

pub(super) struct Running<W> {
    pub(super) generation: u64,
    pub(super) client: Arc<SidecarClient<W>>,
    loaded: bool,
    guard: Box<dyn Send>,
    pump: JoinHandle<()>,
}

pub(super) struct State<W> {
    counter: u64,
    pub(super) process: Option<Running<W>>,
    pub(super) active: Option<Active>,
    pub(super) idle: Option<JoinHandle<()>>,
    pub(super) speech: SpeechState,
    /// Live conversations using the sidecar; while any is open the idle timer must not stop it.
    pub(super) live_holds: usize,
}

impl<W> State<W> {
    fn next_id(&mut self) -> u64 {
        self.counter += 1;
        self.counter
    }
}

enum Next<W> {
    Cancel(Option<Arc<SidecarClient<W>>>),
    Transcribe(Arc<SidecarClient<W>>, u64, String),
}

pub(super) struct Inner<S: Spawner> {
    spawner: S,
    sink: Arc<dyn EventSink>,
    pub(super) speak_sink: OnceLock<Arc<dyn SpeakSink>>,
    pub(super) usage: OnceLock<Arc<dyn LocalUsage>>,
    model_dir: PathBuf,
    state: Mutex<State<S::Writer>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| {
            u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
        })
}

pub struct VoiceManager<S: Spawner> {
    inner: Arc<Inner<S>>,
}

impl<S: Spawner> VoiceManager<S> {
    pub fn new(spawner: S, sink: Arc<dyn EventSink>, model_dir: PathBuf) -> Self {
        let state = State {
            counter: 0,
            process: None,
            active: None,
            idle: None,
            live_holds: 0,
            speech: SpeechState::default(),
        };
        Self {
            inner: Arc::new(Inner {
                spawner,
                sink,
                speak_sink: OnceLock::new(),
                usage: OnceLock::new(),
                model_dir,
                state: Mutex::new(state),
            }),
        }
    }

    pub(super) fn inner(&self) -> Arc<Inner<S>> {
        Arc::clone(&self.inner)
    }

    /// Resolves once the sidecar accepted the start. Whatever ends the recording later arrives as
    /// exactly one event.
    pub async fn start_recording(
        &self,
        session_id: String,
        enabled: bool,
    ) -> Result<(), VoiceError> {
        self.inner.start(session_id, enabled).await
    }

    /// Ends the capture; the transcript, or why there is none, arrives as an event.
    pub async fn stop_recording(&self) {
        self.inner.stop(None).await;
    }

    pub async fn cancel_recording(&self) {
        self.inner.cancel().await;
    }

    pub fn recording(&self) -> Option<RecordingInfo> {
        self.inner.lock().active.as_ref().map(Active::info)
    }

    /// For app exit: kills the sidecar without waiting and without emitting.
    pub fn shutdown(&self) {
        let mut state = self.inner.lock();
        if let Some(idle) = state.idle.take() {
            idle.abort();
        }
        if let Some(cap) = state.active.take().and_then(|active| active.cap) {
            cap.abort();
        }
        state.process = None;
    }
}

impl<S: Spawner> Inner<S> {
    pub(super) fn lock(&self) -> MutexGuard<'_, State<S::Writer>> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn emit(&self, event: VoiceEvent) {
        self.sink.emit(event);
    }

    pub(super) fn launch(self: &Arc<Self>, state: &mut State<S::Writer>) -> Result<(), VoiceError> {
        let Launched {
            client,
            events,
            guard,
        } = self.spawner.spawn()?;
        let generation = state.next_id();
        let pump = tokio::spawn(Arc::clone(self).pump(generation, events));
        state.process = Some(Running {
            generation,
            client: Arc::new(client),
            loaded: false,
            guard,
            pump,
        });
        Ok(())
    }

    async fn start(self: &Arc<Self>, session_id: String, enabled: bool) -> Result<(), VoiceError> {
        if !enabled {
            return Err(VoiceError::VoiceDisabled(
                "Voice input is turned off".to_owned(),
            ));
        }
        let (generation, client, needs_load) = {
            let mut guard = self.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(VoiceError::Busy(
                    "Another dictation is already in progress".to_owned(),
                ));
            }
            if state.process.is_none() {
                self.launch(state)?;
            }
            if let Some(idle) = state.idle.take() {
                idle.abort();
            }
            let process = state.process.as_ref().expect("launched above");
            let process = (
                process.generation,
                Arc::clone(&process.client),
                !process.loaded,
            );
            let seq = state.next_id();
            state.active = Some(Active {
                seq,
                session_id,
                stage: Stage::Starting,
                started_at_ms: now_ms(),
                started: Instant::now(),
                stop_requested: false,
                cancel_requested: false,
                early_error: None,
                cap: None,
            });
            process
        };

        // Speech and a recording never overlap; `active` is set, so no new sentence is accepted.
        self.stop_speaking().await;

        if needs_load {
            match client.load(&self.model_dir, SIDECAR_THREADS).await {
                Ok(_) => {
                    let mut state = self.lock();
                    if let Some(process) = state
                        .process
                        .as_mut()
                        .filter(|p| p.generation == generation)
                    {
                        process.loaded = true;
                    }
                }
                Err(err) => {
                    // A sidecar that could not load is not worth keeping; the next start retries.
                    let mut state = self.lock();
                    state.active = None;
                    if state
                        .process
                        .as_ref()
                        .is_some_and(|p| p.generation == generation)
                    {
                        state.process = None;
                    }
                    return Err(err);
                }
            }
        }

        if self.cancelled_while_starting() {
            return Ok(());
        }
        let started = client.start(None).await;

        // `None`: the recording was cancelled while the start was in flight.
        let running = {
            let mut guard = self.lock();
            let state = &mut *guard;
            let Some(active) = state.active.as_mut() else {
                return Ok(());
            };
            let failure = started
                .as_ref()
                .err()
                .cloned()
                .or_else(|| active.early_error.take());
            if let Some(err) = failure {
                state.active = None;
                self.arm_idle(state);
                return Err(err);
            }
            if active.cancel_requested {
                let done = state.active.take().expect("checked above");
                self.emit(VoiceEvent::Outcome {
                    session_id: done.session_id,
                    kind: Outcome::Cancelled,
                });
                self.arm_idle(state);
                None
            } else {
                active.stage = Stage::Listening;
                active.cap = Some(tokio::spawn(Arc::clone(self).cap(active.seq)));
                self.emit(VoiceEvent::State(Some(active.info())));
                Some((active.seq, active.stop_requested))
            }
        };
        match running {
            Some((seq, true)) => self.stop(Some(seq)).await,
            Some((_, false)) => {}
            None => {
                let _ = client.cancel().await;
            }
        }
        Ok(())
    }

    /// Ends a recording whose cancel arrived before the sidecar was told to start.
    fn cancelled_while_starting(self: &Arc<Self>) -> bool {
        let mut guard = self.lock();
        let state = &mut *guard;
        let Some(active) = state.active.as_ref() else {
            return true;
        };
        if !active.cancel_requested {
            return false;
        }
        let done = state.active.take().expect("checked above");
        self.emit(VoiceEvent::Outcome {
            session_id: done.session_id,
            kind: Outcome::Cancelled,
        });
        self.arm_idle(state);
        true
    }

    async fn cap(self: Arc<Self>, seq: u64) {
        tokio::time::sleep(MAX_RECORDING).await;
        // Detached: the stop aborts this task's handle, which must not cut the stop short.
        tokio::spawn(async move { self.stop(Some(seq)).await });
    }

    /// `only` restricts the stop to one recording, so a late cap timer never ends the next one.
    async fn stop(self: &Arc<Self>, only: Option<u64>) {
        let next = {
            let mut guard = self.lock();
            let state = &mut *guard;
            let Some(active) = state.active.as_mut() else {
                return;
            };
            if only.is_some_and(|seq| seq != active.seq) {
                return;
            }
            match active.stage {
                Stage::Starting => {
                    active.stop_requested = true;
                    return;
                }
                Stage::Transcribing => return,
                Stage::Listening => {}
            }
            if let Some(cap) = active.cap.take() {
                cap.abort();
            }
            let too_short = active.started.elapsed() < MIN_RECORDING;
            let client = state.process.as_ref().map(|p| Arc::clone(&p.client));
            if too_short {
                let done = state.active.take().expect("checked above");
                self.emit(VoiceEvent::Outcome {
                    session_id: done.session_id,
                    kind: Outcome::TooShort,
                });
                self.emit(VoiceEvent::State(None));
                self.arm_idle(state);
                Next::Cancel(client)
            } else {
                let active = state.active.as_mut().expect("checked above");
                active.stage = Stage::Transcribing;
                self.emit(VoiceEvent::State(Some(active.info())));
                match client {
                    Some(client) => Next::Transcribe(client, active.seq, active.session_id.clone()),
                    None => Next::Cancel(None),
                }
            }
        };
        match next {
            Next::Cancel(client) => {
                if let Some(client) = client {
                    let _ = client.cancel().await;
                }
            }
            Next::Transcribe(client, seq, session_id) => {
                let result = client.stop().await;
                self.finish_transcription(seq, session_id, result);
            }
        }
    }

    fn finish_transcription(
        self: &Arc<Self>,
        seq: u64,
        session_id: String,
        result: Result<super::sidecar::Transcript, VoiceError>,
    ) {
        let mut guard = self.lock();
        let state = &mut *guard;
        // A cancel or a sidecar failure already ended this recording and reported it.
        if state.active.as_ref().is_none_or(|active| active.seq != seq) {
            return;
        }
        state.active = None;
        match result {
            Ok(transcript) if transcript.text.trim().is_empty() => {
                self.emit(VoiceEvent::Outcome {
                    session_id,
                    kind: Outcome::Empty,
                });
            }
            Ok(transcript) => {
                self.record_local(VoiceMode::Dictation, transcript.audio_ms);
                self.emit(VoiceEvent::Transcript {
                    session_id,
                    text: transcript.text,
                    audio_ms: transcript.audio_ms,
                    infer_ms: transcript.infer_ms,
                });
            }
            Err(error) => self.emit(VoiceEvent::Error {
                session_id: Some(session_id),
                error,
            }),
        }
        self.emit(VoiceEvent::State(None));
        self.arm_idle(state);
    }

    async fn cancel(self: &Arc<Self>) {
        let client = {
            let mut guard = self.lock();
            let state = &mut *guard;
            let Some(active) = state.active.as_mut() else {
                return;
            };
            if active.stage == Stage::Starting {
                active.cancel_requested = true;
                return;
            }
            let done = state.active.take().expect("checked above");
            if let Some(cap) = done.cap {
                cap.abort();
            }
            self.emit(VoiceEvent::Outcome {
                session_id: done.session_id,
                kind: Outcome::Cancelled,
            });
            self.emit(VoiceEvent::State(None));
            self.arm_idle(state);
            state.process.as_ref().map(|p| Arc::clone(&p.client))
        };
        if let Some(client) = client {
            let _ = client.cancel().await;
        }
    }

    /// Reports `error` for the running recording. One still starting reports it from `start`.
    fn fail_active(&self, state: &mut State<S::Writer>, error: VoiceError) {
        let Some(active) = state.active.as_mut() else {
            return;
        };
        if active.stage == Stage::Starting {
            active.early_error.get_or_insert(error);
            return;
        }
        let Some(done) = state.active.take() else {
            return;
        };
        if let Some(cap) = done.cap {
            cap.abort();
        }
        self.emit(VoiceEvent::Error {
            session_id: Some(done.session_id),
            error,
        });
        self.emit(VoiceEvent::State(None));
    }

    async fn pump(self: Arc<Self>, generation: u64, mut events: UnboundedReceiver<SidecarEvent>) {
        while let Some(event) = events.recv().await {
            // Live audio has its own subscriber; every event is offered, it keeps the ones it needs.
            live_route().deliver(&event);
            let consumed = self.on_speech_event(generation, &event);
            match event {
                SidecarEvent::Error { error, .. } if !consumed => {
                    let mut guard = self.lock();
                    let state = &mut *guard;
                    if state
                        .process
                        .as_ref()
                        .is_some_and(|p| p.generation == generation)
                    {
                        self.fail_active(state, error);
                        self.arm_idle(state);
                    }
                }
                SidecarEvent::Exited => break,
                SidecarEvent::Ready { .. }
                | SidecarEvent::Transcript { .. }
                | SidecarEvent::SpeakStarted { .. }
                | SidecarEvent::SpeakDone { .. }
                | SidecarEvent::AudioChunk { .. }
                | SidecarEvent::AudioEnd { .. }
                | SidecarEvent::Error { .. } => {}
            }
        }
        let mut guard = self.lock();
        let state = &mut *guard;
        if state
            .process
            .as_ref()
            .is_some_and(|p| p.generation == generation)
        {
            state.process = None;
            if let Some(idle) = state.idle.take() {
                idle.abort();
            }
            let error = VoiceError::Internal("The speech sidecar stopped unexpectedly".to_owned());
            self.fail_active(state, error);
        }
    }

    /// Arms the idle timer when a sidecar is up; a later start cancels it.
    pub(super) fn arm_idle(self: &Arc<Self>, state: &mut State<S::Writer>) {
        if let Some(idle) = state.idle.take() {
            idle.abort();
        }
        if state.process.is_some() {
            state.idle = Some(tokio::spawn(Arc::clone(self).idle_shutdown()));
        }
    }

    async fn idle_shutdown(self: Arc<Self>) {
        tokio::time::sleep(IDLE_SHUTDOWN).await;
        let running = {
            let mut state = self.lock();
            if state.active.is_some() || state.speech.busy() || state.live_holds > 0 {
                return;
            }
            state.idle = None;
            state.process.take()
        };
        if let Some(running) = running {
            let _ = running.client.shutdown().await;
            // The sidecar exits on its own; the guard kills it if it does not.
            let _ = tokio::time::timeout(SHUTDOWN_GRACE, running.pump).await;
            drop(running.guard);
        }
    }
}

#[cfg(test)]
#[path = "manager.test.rs"]
mod tests;
