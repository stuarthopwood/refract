//! Spoken replies (#2502): sentences of a Personal Agent reply go to the sidecar the recording
//! manager runs, one process and one idle timer for both. The sidecar starts on the first
//! sentence, loads the speech model before it, and is left to the idle timer afterwards.

use std::collections::VecDeque;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use refract_voice::protocol::SpeakDoneReason;
use tokio::sync::oneshot;

use super::error::VoiceError;
use super::events::{SpeakEvent, SpeakSink};
use super::manager::{Inner, State, VoiceManager};
use super::manifest::Manifest;
use super::sidecar::SidecarEvent;
use super::spawn::{Spawner, SIDECAR_THREADS};
use crate::store::session_kind::SessionKind;
use crate::usage::voice_recorder::VoiceMode;

/// How long a stop waits for the sidecar's acknowledgement before carrying on without it.
const STOP_GRACE: Duration = Duration::from_secs(5);
/// Replies remembered as stopped or failed, so their late sentences are dropped.
const DEAD_REPLIES: usize = 16;
/// A sentence sent but not yet given its command id; ids are assigned right after the write.
const UNASSIGNED: u64 = 0;

/// Looks a session's kind up by id; `None` when there is no such session.
pub type KindLookup =
    Arc<dyn Fn(String) -> Pin<Box<dyn Future<Output = Option<SessionKind>> + Send>> + Send + Sync>;

#[derive(Clone)]
struct Sent {
    id: u64,
    session_id: String,
    reply_id: String,
    index: u32,
}

/// What a sidecar event did to the speech state.
#[derive(Default)]
pub(super) struct Applied {
    events: Vec<SpeakEvent>,
    /// The event belonged to speech, so the recording side must not treat it as its own.
    consumed: bool,
    /// Sentences of a failed reply are still queued in the sidecar.
    stop: bool,
    /// Audio milliseconds of each reply this event ended, one entry per reply.
    spoken_ms: Vec<u64>,
}

/// What the manager knows about speech; lives in the manager's state, under its lock.
#[derive(Default)]
pub(super) struct SpeechState {
    /// Sentences sent to the sidecar and not yet answered, oldest first.
    sent: Vec<Sent>,
    /// The reply being accepted and the next index it takes.
    reply: Option<(String, u32)>,
    /// Replies that were stopped or failed; their later sentences are dropped without a word.
    dead: VecDeque<String>,
    /// The reply the renderer was last told is speaking.
    announced: Option<(String, String)>,
    stop_waiters: Vec<oneshot::Sender<()>>,
    /// The process generation and clip version the speech model was loaded for.
    loaded: Option<(u64, u64)>,
    /// Audio milliseconds finished so far per reply still in flight.
    spoken: Vec<(String, u64)>,
}

impl SpeechState {
    /// Speech is in flight, so the sidecar must not be shut down.
    pub(super) fn busy(&self) -> bool {
        !self.sent.is_empty() || !self.stop_waiters.is_empty()
    }

    fn is_dead(&self, reply_id: &str) -> bool {
        self.dead.iter().any(|dead| dead == reply_id)
    }

    fn add_spoken(&mut self, reply_id: &str, ms: u64) {
        match self.spoken.iter_mut().find(|(id, _)| id == reply_id) {
            Some((_, total)) => *total = total.saturating_add(ms),
            None => self.spoken.push((reply_id.to_owned(), ms)),
        }
    }

    fn take_spoken(&mut self, reply_id: &str) -> Option<u64> {
        let at = self.spoken.iter().position(|(id, _)| id == reply_id)?;
        Some(self.spoken.remove(at).1)
    }

    fn take_all_spoken(&mut self) -> Vec<u64> {
        self.spoken.drain(..).map(|(_, ms)| ms).collect()
    }

    fn kill(&mut self, reply_id: &str) {
        if self.is_dead(reply_id) {
            return;
        }
        if self.dead.len() == DEAD_REPLIES {
            self.dead.pop_front();
        }
        self.dead.push_back(reply_id.to_owned());
    }

    fn kill_all(&mut self) {
        let mut ids: Vec<String> = self.sent.iter().map(|s| s.reply_id.clone()).collect();
        ids.extend(self.reply.as_ref().map(|(id, _)| id.clone()));
        for id in ids {
            self.kill(&id);
        }
    }

    /// False for a sentence to drop: its reply was stopped or failed, or its index repeats or lags.
    fn admit(&mut self, reply_id: &str, index: u32) -> bool {
        if self.is_dead(reply_id) {
            return false;
        }
        match &mut self.reply {
            Some((current, next)) if current == reply_id => {
                if index < *next {
                    return false;
                }
                *next = index + 1;
            }
            _ => self.reply = Some((reply_id.to_owned(), index + 1)),
        }
        true
    }

    fn register(&mut self, session_id: &str, reply_id: &str, index: u32) {
        self.sent.push(Sent {
            id: UNASSIGNED,
            session_id: session_id.to_owned(),
            reply_id: reply_id.to_owned(),
            index,
        });
    }

    fn assign(&mut self, id: u64) {
        if let Some(sent) = self.sent.iter_mut().find(|s| s.id == UNASSIGNED) {
            sent.id = id;
        }
    }

    fn unregister_unassigned(&mut self) {
        self.sent.retain(|s| s.id != UNASSIGNED);
    }

    /// A refusal can arrive before the writer got to name its command, so it falls back to the
    /// one sentence still unnamed.
    fn forget(&mut self, id: u64) -> Option<Sent> {
        let at = self
            .sent
            .iter()
            .position(|s| s.id == id)
            .or_else(|| self.sent.iter().position(|s| s.id == UNASSIGNED))?;
        Some(self.sent.remove(at))
    }

    fn idle_event(&mut self) -> Option<SpeakEvent> {
        let (session_id, reply_id) = self.announced.take()?;
        Some(SpeakEvent::State {
            session_id,
            reply_id,
            speaking: false,
        })
    }

    /// One report per reply: the error, then the idle state; later failures of it stay silent.
    fn fail(&mut self, who: &Sent, error: VoiceError, applied: &mut Applied) {
        if self.is_dead(&who.reply_id) {
            return;
        }
        self.kill(&who.reply_id);
        applied.events.push(SpeakEvent::Error {
            session_id: who.session_id.clone(),
            reply_id: who.reply_id.clone(),
            error,
        });
        let idle = self.idle_event().unwrap_or(SpeakEvent::State {
            session_id: who.session_id.clone(),
            reply_id: who.reply_id.clone(),
            speaking: false,
        });
        applied.events.push(idle);
        applied.stop = self.sent.iter().any(|s| s.reply_id == who.reply_id);
    }

    /// Folds one sidecar event in.
    fn apply(&mut self, event: &SidecarEvent) -> Applied {
        let mut applied = Applied::default();
        match event {
            SidecarEvent::SpeakStarted { reply_id, .. } => {
                applied.consumed = true;
                let who = self.sent.iter().find(|s| &s.reply_id == reply_id);
                if let (Some(who), None, false) = (who, &self.announced, self.is_dead(reply_id)) {
                    let announced = (who.session_id.clone(), who.reply_id.clone());
                    applied.events.push(SpeakEvent::State {
                        session_id: announced.0.clone(),
                        reply_id: announced.1.clone(),
                        speaking: true,
                    });
                    self.announced = Some(announced);
                }
            }
            SidecarEvent::SpeakDone {
                reply_id,
                index,
                reason,
                audio_ms,
            } => {
                applied.consumed = true;
                if !reply_id.is_empty() {
                    self.add_spoken(reply_id, *audio_ms);
                }
                if *reason == SpeakDoneReason::Stopped {
                    // The sidecar dropped its whole queue; one acknowledgement covers all of it.
                    self.sent.clear();
                    for waiter in self.stop_waiters.drain(..) {
                        let _ = waiter.send(());
                    }
                    applied.spoken_ms = self.take_all_spoken();
                } else {
                    self.sent
                        .retain(|s| !(&s.reply_id == reply_id && s.index == *index));
                    // The reply's last queued sentence is done, so its audio is final.
                    if !self.sent.iter().any(|s| &s.reply_id == reply_id) {
                        applied.spoken_ms.extend(self.take_spoken(reply_id));
                    }
                }
                if self.sent.is_empty() {
                    applied.events.extend(self.idle_event());
                }
            }
            SidecarEvent::Error { id, error } => {
                // A refusal names its command and gets no `speakDone`; a failure while
                // generating has no id and is followed by one for its sentence.
                let who = match id {
                    Some(id) => self.forget(*id),
                    None => self.sent.first().cloned(),
                };
                if let Some(who) = who {
                    applied.consumed = true;
                    self.fail(&who, error.clone(), &mut applied);
                }
            }
            SidecarEvent::Exited => {
                let who = self.sent.first().cloned().or_else(|| {
                    let (session_id, reply_id) = self.announced.clone()?;
                    Some(Sent {
                        id: UNASSIGNED,
                        session_id,
                        reply_id,
                        index: 0,
                    })
                });
                if let Some(who) = who {
                    let error =
                        VoiceError::Internal("The speech sidecar stopped unexpectedly".to_owned());
                    self.fail(&who, error, &mut applied);
                }
                applied.stop = false;
                self.sent.clear();
                applied.spoken_ms.extend(self.take_all_spoken());
                self.stop_waiters.clear();
                self.loaded = None;
            }
            SidecarEvent::Ready { .. }
            | SidecarEvent::Transcript { .. }
            | SidecarEvent::AudioChunk { .. }
            | SidecarEvent::AudioEnd { .. } => {}
        }
        applied
    }
}

impl<S: Spawner> Inner<S> {
    /// Called by the manager's event pump for every event of process `generation`. True when the
    /// event was speech's own.
    pub(super) fn on_speech_event(self: &Arc<Self>, generation: u64, event: &SidecarEvent) -> bool {
        let applied = {
            let mut guard = self.lock();
            let state = &mut *guard;
            if state.process.as_ref().map(|p| p.generation) != Some(generation) {
                return false;
            }
            let applied = state.speech.apply(event);
            if applied.consumed && !state.speech.busy() && state.active.is_none() {
                self.arm_idle(state);
            }
            applied
        };
        for ms in applied.spoken_ms.iter().copied().filter(|ms| *ms > 0) {
            self.record_local(VoiceMode::Replies, ms);
        }
        if let Some(sink) = self.speak_sink.get() {
            for event in applied.events {
                sink.emit(event);
            }
        }
        if applied.stop {
            let inner = Arc::clone(self);
            tokio::spawn(async move { inner.stop_speaking().await });
        }
        applied.consumed
    }

    /// Drops the queue and silences output, and returns once the sidecar said it did. Every reply
    /// in flight is ignored from here on.
    pub(super) async fn stop_speaking(self: &Arc<Self>) {
        self.silence(None).await;
    }

    /// `only` stops that reply alone: the sidecar's stop drops its whole queue, so it is sent only
    /// when no other reply has a sentence queued there. Otherwise a sentence of `only` already
    /// sent may still play; its later sentences are dropped.
    pub(super) async fn silence(self: &Arc<Self>, only: Option<&str>) {
        let (client, acknowledged) = {
            let mut guard = self.lock();
            let state = &mut *guard;
            match only {
                None => state.speech.kill_all(),
                Some(reply_id) => {
                    state.speech.kill(reply_id);
                    if state.speech.sent.iter().any(|s| s.reply_id != reply_id) {
                        return;
                    }
                }
            }
            let Some(process) = state.process.as_ref() else {
                return;
            };
            if !state.speech.busy() {
                return;
            }
            let client = Arc::clone(&process.client);
            let (done, acknowledged) = oneshot::channel();
            state.speech.stop_waiters.push(done);
            (client, acknowledged)
        };
        if client.speak_stop().await.is_err() {
            let mut state = self.lock();
            state.speech.sent.clear();
            state.speech.stop_waiters.clear();
            return;
        }
        let _ = tokio::time::timeout(STOP_GRACE, acknowledged).await;
    }

    /// A stop that landed while a sentence was being sent found it unsent; silence only its reply
    /// so a stop aimed at it cannot cut another one off.
    pub(super) async fn silence_if_stopped(self: &Arc<Self>, reply_id: &str) {
        if self.lock().speech.is_dead(reply_id) {
            self.silence(Some(reply_id)).await;
        }
    }
}

/// Speaks Personal Agent replies through the recording manager's sidecar.
pub struct SpeakManager<S: Spawner> {
    inner: Arc<Inner<S>>,
    kinds: KindLookup,
    model_dir: PathBuf,
    model_files: Manifest,
    clip: PathBuf,
    default_voice: PathBuf,
    /// Bumped when the reply-voice clip changes, so the next sentence reloads the model.
    clip_version: AtomicU64,
    /// Sentences go out one at a time, so a model load never lets a later one overtake an earlier.
    gate: tokio::sync::Mutex<()>,
}

impl<S: Spawner> SpeakManager<S> {
    pub fn new(
        voice: &VoiceManager<S>,
        sink: Arc<dyn SpeakSink>,
        kinds: KindLookup,
        model_dir: PathBuf,
        model_files: Manifest,
        clip: PathBuf,
        default_voice: PathBuf,
    ) -> Self {
        let inner = voice.inner();
        assert!(
            inner.speak_sink.set(sink).is_ok(),
            "a voice manager has one speak manager"
        );
        Self {
            inner,
            kinds,
            model_dir,
            model_files,
            clip,
            default_voice,
            clip_version: AtomicU64::new(0),
            gate: tokio::sync::Mutex::new(()),
        }
    }

    /// The reply-voice clip was picked or removed.
    pub fn clip_changed(&self) {
        self.clip_version.fetch_add(1, Ordering::Relaxed);
    }

    /// Queues one sentence. Resolves once it is queued, not once it is spoken; a sentence of a
    /// stopped or failed reply, or one that repeats an index, resolves without being spoken.
    pub async fn speak(
        &self,
        session_id: String,
        reply_id: String,
        index: u32,
        text: String,
        enabled: bool,
    ) -> Result<(), VoiceError> {
        let _turn = self.gate.lock().await;
        self.precheck(&session_id, enabled).await?;
        let version = self.clip_version.load(Ordering::Relaxed);
        let check_files = {
            let mut guard = self.inner.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(recording_active());
            }
            if !state.speech.admit(&reply_id, index) {
                return Ok(());
            }
            state
                .process
                .as_ref()
                .is_none_or(|p| state.speech.loaded != Some((p.generation, version)))
        };
        if check_files {
            if let Err(error) = self.check_files() {
                return Err(self.give_up(&reply_id, error));
            }
        }

        let (client, generation, needs_load) = {
            let mut guard = self.inner.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(self.give_up_locked(state, &reply_id, recording_active()));
            }
            if state.process.is_none() {
                if let Err(error) = self.inner.launch(state) {
                    return Err(self.give_up_locked(state, &reply_id, error));
                }
            }
            if let Some(idle) = state.idle.take() {
                idle.abort();
            }
            let process = state.process.as_ref().expect("launched above");
            (
                Arc::clone(&process.client),
                process.generation,
                state.speech.loaded != Some((process.generation, version)),
            )
        };

        if needs_load {
            let loaded = client
                .load_tts(
                    &self.model_dir,
                    super::reply_voice(&self.clip, &self.default_voice),
                    SIDECAR_THREADS,
                )
                .await;
            let mut guard = self.inner.lock();
            let state = &mut *guard;
            let alive = state
                .process
                .as_ref()
                .is_some_and(|p| p.generation == generation);
            match loaded {
                Ok(_) if alive => state.speech.loaded = Some((generation, version)),
                Ok(_) => {
                    let error = VoiceError::Internal("The speech sidecar stopped".to_owned());
                    return Err(self.give_up_locked(state, &reply_id, error));
                }
                Err(error) => {
                    // A sidecar that could not load is not worth keeping; the next sentence retries.
                    if alive {
                        state.process = None;
                    }
                    return Err(self.give_up_locked(state, &reply_id, error));
                }
            }
        }

        {
            let mut guard = self.inner.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(self.give_up_locked(state, &reply_id, recording_active()));
            }
            if state.speech.is_dead(&reply_id) {
                return Ok(());
            }
            state.speech.register(&session_id, &reply_id, index);
        }
        match client.speak(reply_id.clone(), index, text).await {
            Ok(id) => self.inner.lock().speech.assign(id),
            Err(error) => {
                self.inner.lock().speech.unregister_unassigned();
                return Err(self.give_up(&reply_id, error));
            }
        }
        self.inner.silence_if_stopped(&reply_id).await;
        Ok(())
    }

    /// Idempotent; resolves once output is silent.
    pub async fn stop_speaking(&self) {
        self.inner.stop_speaking().await;
    }

    /// Stops one reply: its later sentences are dropped and any other reply carries on. Its queued
    /// audio is silenced only when no other reply has a sentence queued; otherwise a sentence of
    /// it already sent may still play. The gate keeps a sentence of another reply from being sent
    /// between the check and the sidecar's stop.
    pub async fn stop_reply(&self, reply_id: &str) {
        let _turn = self.gate.lock().await;
        self.inner.silence(Some(reply_id)).await;
    }

    /// Only a Personal Agent speaks, and only while spoken replies are on.
    async fn precheck(&self, session_id: &str, enabled: bool) -> Result<(), VoiceError> {
        if (self.kinds)(session_id.to_owned()).await != Some(SessionKind::Personal) {
            return Err(VoiceError::NotPersonalAgent(
                "Only the Personal Agent speaks its replies".to_owned(),
            ));
        }
        if !enabled {
            return Err(VoiceError::RepliesDisabled(
                "Spoken replies are turned off".to_owned(),
            ));
        }
        Ok(())
    }

    /// The model files include the default voice, so a missing user clip is never a failure here.
    fn check_files(&self) -> Result<(), VoiceError> {
        if !super::model_files_present(&self.model_dir, &self.model_files) {
            return Err(VoiceError::TtsModelMissing(
                "The speech model is not downloaded".to_owned(),
            ));
        }
        Ok(())
    }

    fn give_up(&self, reply_id: &str, error: VoiceError) -> VoiceError {
        let mut guard = self.inner.lock();
        self.give_up_locked(&mut guard, reply_id, error)
    }

    /// A refused sentence ends its reply, and a sidecar left with nothing to do goes back to idle.
    fn give_up_locked(
        &self,
        state: &mut State<S::Writer>,
        reply_id: &str,
        error: VoiceError,
    ) -> VoiceError {
        state.speech.kill(reply_id);
        if !state.speech.busy() && state.active.is_none() {
            self.inner.arm_idle(state);
        }
        error
    }
}

#[path = "speak_audio.rs"]
mod audio;

fn recording_active() -> VoiceError {
    VoiceError::RecordingActive("A recording is in progress".to_owned())
}

#[cfg(test)]
#[path = "speak.test.rs"]
mod tests;
