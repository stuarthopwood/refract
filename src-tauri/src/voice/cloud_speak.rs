//! Spoken replies on Gemini voices: each sentence is synthesised, then handed to the sidecar's
//! player in sentence order. Synthesis of the next sentence overlaps the current one (two
//! requests at a time per reply); playback never does, and a stopped reply stops asking Gemini
//! for more.

use std::collections::{BTreeSet, VecDeque};
use std::ops::Deref;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::{watch, Semaphore};

use super::cloud_usage::{CloudUsage, UsageRow};
use super::error::VoiceError;
use super::gemini::audio::AudioClip;
use super::gemini::client::GeminiClient;
use super::gemini::errors::{
    detail_fields, detailed_message, FailedCall, FailureDetail, TransportFailure,
};
use super::gemini::speech::{ReqwestSpeechTransport, SpeechAudio, SpeechResponse, SpeechTransport};
use super::gemini::{ApiKey, GeminiError, VoiceMode};
use super::spawn::Spawner;
use super::speak::SpeakManager;
use crate::usage::voice_recorder::{EndReason, VoiceMode as UsageMode};

/// The prebuilt voice a Replies request uses when the user has chosen none.
pub const DEFAULT_REPLIES_VOICE: &str = "Kore";
/// The one sentence the audition button speaks.
pub const AUDITION_SAMPLE: &str = "This is how your replies will sound.";
/// Evicted stopped reply IDs remembered, so a late sentence is not spoken as a new reply.
const MAX_FORGOTTEN: usize = 128;
/// Replies remembered at once; a stopped idle one is forgotten first, as a reply is short-lived.
const MAX_REPLIES: usize = 32;
/// Synthesis requests one reply may have in flight at once.
const MAX_IN_FLIGHT: usize = 2;
/// How long a sentence waits for the ones before it; past it an earlier sentence that never
/// arrived is given up on, since a single request is bounded at 60 s.
const TURN_TIMEOUT: Duration = Duration::from_secs(180);

/// Where one sentence's text becomes audio.
#[allow(async_fn_in_trait)]
pub trait Synthesizer {
    /// Speaks `text` with `voice` on `model`.
    async fn render(&self, model: &str, voice: &str, text: &str)
        -> Result<SpeechAudio, FailedCall>;
}

impl<T: SpeechTransport> Synthesizer for GeminiClient<T> {
    async fn render(
        &self,
        model: &str,
        voice: &str,
        text: &str,
    ) -> Result<SpeechAudio, FailedCall> {
        self.synthesize(model, voice, text).await
    }
}

/// Where a synthesised clip is played.
#[allow(async_fn_in_trait)]
pub trait ClipPlayer {
    /// Sends the clip to the player; resolves once it is sent, not once it is heard.
    async fn play(&self, request: &SentenceRequest, clip: &AudioClip) -> Result<(), VoiceError>;
}

impl<S: Spawner> ClipPlayer for SpeakManager<S> {
    async fn play(&self, request: &SentenceRequest, clip: &AudioClip) -> Result<(), VoiceError> {
        self.speak_audio(
            request.session_id.clone(),
            request.reply_id.clone(),
            request.index,
            clip,
            request.enabled,
        )
        .await
    }
}

/// The model and voice a reply is spoken with; `voice: None` is the default voice.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpeechTarget {
    pub model: String,
    pub voice: Option<String>,
}

impl SpeechTarget {
    fn voice(&self) -> &str {
        self.voice.as_deref().unwrap_or(DEFAULT_REPLIES_VOICE)
    }
}

/// One sentence of a reply. Indices count from 0 within a reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentenceRequest {
    pub session_id: String,
    pub reply_id: String,
    pub index: u32,
    pub text: String,
    /// The Spoken replies setting, as `SpeakManager::speak_audio` takes it.
    pub enabled: bool,
}

/// A sentence that was not spoken, by who refused it.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CloudSpeakError {
    /// Refused before any request was sent, so there is no model, status or reason to name.
    #[error(transparent)]
    Gemini(#[from] GeminiError),
    /// A request Google did not answer with audio; the message names the model, the status and
    /// Google's reason.
    #[error("{}", detailed_message(.error, .model, .detail))]
    Failed {
        error: GeminiError,
        model: String,
        detail: FailureDetail,
    },
    #[error(transparent)]
    Voice(#[from] VoiceError),
}

impl From<FailedCall> for CloudSpeakError {
    fn from(failed: FailedCall) -> Self {
        Self::Failed {
            error: failed.error,
            model: failed.model,
            detail: failed.detail,
        }
    }
}

impl CloudSpeakError {
    /// The wire code the renderer maps to its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Gemini(error) | Self::Failed { error, .. } => error.code(),
            Self::Voice(error) => error.code(),
        }
    }
}

/// The `voice-gemini-error` event body for a failed reply sentence; `text` lets the renderer
/// offer "Use local this time". The messages are already free of the key. `model`, `status` and
/// `reason` are present only when Google's answer gave them.
pub fn gemini_error_payload(error: &CloudSpeakError, reply_id: &str, text: &str) -> Value {
    let mut payload = json!({
        "mode": VoiceMode::Replies,
        "code": error.code(),
        "message": error.to_string(),
        "replyId": reply_id,
        "text": text,
    });
    if let (Some(fields), CloudSpeakError::Failed { model, detail, .. }) =
        (payload.as_object_mut(), error)
    {
        fields.extend(detail_fields(model, detail));
    }
    payload
}

/// A reply's turn counter: sentence `n` plays once every sentence before it is done or has given up.
#[derive(Default)]
struct Turn {
    next: u32,
    /// Sentences ahead of `next` that gave up before their turn; `next` steps over them.
    gave_up: BTreeSet<u32>,
    dead: bool,
}

impl Turn {
    /// Moves `next` past every sentence that has ended, and forgets the ones already passed.
    fn step(&mut self) {
        let next = self.next;
        self.gave_up.retain(|index| *index >= next);
        while self.gave_up.remove(&self.next) {
            self.next = self.next.saturating_add(1);
        }
    }
}

struct Reply {
    id: String,
    turn: watch::Sender<Turn>,
    requests: Semaphore,
    /// Sentences currently being spoken; a reply with none may be forgotten.
    active: AtomicUsize,
}

impl Reply {
    fn new(id: &str) -> Self {
        Self {
            id: id.to_owned(),
            turn: watch::channel(Turn::default()).0,
            requests: Semaphore::new(MAX_IN_FLIGHT),
            active: AtomicUsize::new(0),
        }
    }

    fn is_dead(&self) -> bool {
        self.turn.borrow().dead
    }

    /// Marks the reply stopped; `false` when it already was.
    fn kill(&self) -> bool {
        self.turn
            .send_if_modified(|turn| !std::mem::replace(&mut turn.dead, true))
    }

    /// Ends sentence `index`'s turn; the next one starts once every earlier sentence has ended.
    fn finish(&self, index: u32) {
        self.turn.send_modify(|turn| {
            turn.gave_up.insert(index);
            turn.step();
        });
    }

    /// Waits until at most `ahead` sentences before `index` are still unfinished; `false` when
    /// the reply was stopped meanwhile, or when an earlier sentence never showed up within
    /// `TURN_TIMEOUT`: `index` is then stale, so it is dropped unplayed and its turn passed on.
    async fn wait_turn(&self, index: u32, ahead: u32) -> bool {
        let reach = index.saturating_sub(ahead);
        let mut turn = self.turn.subscribe();
        let waited = tokio::time::timeout(
            TURN_TIMEOUT,
            turn.wait_for(|turn| turn.dead || turn.next >= reach),
        )
        .await;
        match waited {
            Ok(done) => done.is_ok_and(|turn| !turn.dead),
            Err(_) => {
                self.turn.send_modify(|turn| {
                    turn.next = turn.next.max(index);
                    turn.step();
                });
                false
            }
        }
    }

    /// Resolves once the reply is stopped.
    async fn wait_dead(&self) {
        let mut turn = self.turn.subscribe();
        // The sender lives in `self`, so the wait ends only when the reply is dead.
        let _ = turn.wait_for(|turn| turn.dead).await;
    }

    /// Renders `text` with at most `MAX_IN_FLIGHT` requests of this reply at once; `None` when the
    /// reply is stopped, which drops the request. The slot is free again before playback. The
    /// usage row opens once a slot is held and closes with what Gemini answered, so a sentence
    /// dropped unplayed afterwards is still counted; a stop that drops the request closes it as a
    /// user stop.
    async fn render<Y: Synthesizer>(
        &self,
        synth: &Y,
        target: &SpeechTarget,
        text: &str,
        usage: Option<&Arc<dyn CloudUsage>>,
    ) -> Option<Result<SpeechAudio, FailedCall>> {
        let opened = OnceLock::new();
        let rendered = tokio::select! {
            biased;
            () = self.wait_dead() => None,
            spoken = async {
                let _slot = self.requests.acquire().await.ok()?;
                if let Some(row) =
                    usage.and_then(|usage| UsageRow::open(usage, UsageMode::Replies, &target.model))
                {
                    let _ = opened.set(row);
                }
                let spoken = synth.render(&target.model, target.voice(), text).await;
                if let Some(row) = opened.get() {
                    settle(row, &spoken);
                }
                Some(spoken)
            } => spoken,
        };
        if rendered.is_none() {
            if let Some(row) = opened.get() {
                row.cancelled();
            }
        }
        rendered
    }
}

/// Closes a sentence's row with the audio and usage Gemini reported, or the failure's.
fn settle(row: &UsageRow, spoken: &Result<SpeechAudio, FailedCall>) {
    match spoken {
        Ok(audio) => row.finish(
            audio.audio_seconds,
            audio.usage_metadata.as_ref(),
            EndReason::Normal,
        ),
        Err(failed) => row.finish(
            failed.audio_seconds,
            failed.usage_metadata.as_ref(),
            EndReason::Error,
        ),
    }
}

/// A reply held by a sentence being spoken; it is not forgotten while held.
struct Active(Arc<Reply>);

impl Deref for Active {
    type Target = Reply;

    fn deref(&self) -> &Reply {
        &self.0
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Ends the sentence's turn when dropped, so a sentence cancelled, failed or panicking before or
/// during its turn still lets the later ones through, in order.
struct FinishOnDrop<'a> {
    reply: &'a Reply,
    index: u32,
}

impl Drop for FinishOnDrop<'_> {
    fn drop(&mut self) {
        self.reply.finish(self.index);
    }
}

/// Marks an audition in flight until dropped.
pub struct AuditionGuard(Arc<AtomicBool>);

impl Drop for AuditionGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// Lets a transport shared between sentences be used as the transport itself.
impl<T: SpeechTransport> SpeechTransport for Arc<T> {
    async fn generate(
        &self,
        key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<SpeechResponse, TransportFailure> {
        (**self).generate(key, model, body).await
    }
}

/// Replies in flight, plus the IDs of recently evicted stopped ones.
#[derive(Default)]
struct Replies {
    live: VecDeque<Arc<Reply>>,
    forgotten: VecDeque<String>,
}

/// The Gemini spoken-reply pipeline's state: which replies are in flight and which were stopped.
#[derive(Default)]
pub struct CloudSpeaker {
    replies: Mutex<Replies>,
    transport: Mutex<Option<Arc<ReqwestSpeechTransport>>>,
    audition_busy: Arc<AtomicBool>,
    /// Counts each synthesised sentence; `None` counts nothing.
    usage: Option<Arc<dyn CloudUsage>>,
}

impl CloudSpeaker {
    /// A speaker with no replies yet and no usage counting.
    pub fn new() -> Self {
        Self::default()
    }

    /// Counts every sentence this speaker sends to Gemini, one row per request.
    #[must_use]
    pub fn with_usage(mut self, usage: Option<Arc<dyn CloudUsage>>) -> Self {
        self.usage = usage;
        self
    }

    /// The one HTTP transport every sentence and audition shares, built on first use.
    pub fn transport(&self) -> Result<Arc<ReqwestSpeechTransport>, GeminiError> {
        let mut slot = self
            .transport
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(built) = slot.as_ref() {
            return Ok(Arc::clone(built));
        }
        let built = Arc::new(ReqwestSpeechTransport::new()?);
        *slot = Some(Arc::clone(&built));
        Ok(built)
    }

    /// Claims the audition slot; `None` while another audition is still being spoken.
    pub fn begin_audition(&self) -> Option<AuditionGuard> {
        self.audition_busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| AuditionGuard(Arc::clone(&self.audition_busy)))
    }

    /// Finds or creates the reply and holds it. A full list forgets only a stopped reply with no
    /// sentence being spoken, and remembers its ID so a late sentence cannot revive it; a live
    /// reply is never reset to its first sentence, so the list may outgrow `MAX_REPLIES` until
    /// the next stop.
    fn enter(&self, reply_id: &str) -> Active {
        let mut state = self.replies.lock().unwrap_or_else(PoisonError::into_inner);
        let found = state
            .live
            .iter()
            .find(|reply| reply.id == reply_id)
            .cloned();
        let reply = match found {
            Some(found) => found,
            None if state.forgotten.iter().any(|id| id == reply_id) => {
                let reply = Arc::new(Reply::new(reply_id));
                reply.kill();
                reply
            }
            None => {
                if state.live.len() >= MAX_REPLIES {
                    let evict = state.live.iter().position(|reply| {
                        reply.active.load(Ordering::Acquire) == 0 && reply.is_dead()
                    });
                    if let Some(evict) = evict {
                        if let Some(gone) = state.live.remove(evict) {
                            if state.forgotten.len() >= MAX_FORGOTTEN {
                                state.forgotten.pop_front();
                            }
                            state.forgotten.push_back(gone.id.clone());
                        }
                    }
                }
                let reply = Arc::new(Reply::new(reply_id));
                state.live.push_back(Arc::clone(&reply));
                reply
            }
        };
        reply.active.fetch_add(1, Ordering::AcqRel);
        Active(reply)
    }

    /// Stops one reply: its sentences still waiting are dropped and none is synthesised after.
    /// Works for a reply not yet seen, so a late first sentence is refused too. `false` when the
    /// reply was already stopped, so a caller reports its failure once.
    pub fn stop_reply(&self, reply_id: &str) -> bool {
        self.enter(reply_id).kill()
    }

    /// Stops every reply in flight (barge-in, or the stop button).
    pub fn stop_all(&self) {
        let state = self.replies.lock().unwrap_or_else(PoisonError::into_inner);
        for reply in state.live.iter() {
            reply.kill();
        }
    }

    /// A reply ID no reply or earlier audition shares.
    pub fn fresh_audition_id() -> String {
        format!("audition-{}", uuid::Uuid::new_v4())
    }

    /// Speaks one sentence. Sentences of a reply play in index order whatever order their
    /// synthesis finishes in; a sentence is synthesised only once the one two before it has
    /// played, so at most two clips are rendered or held. A stopped reply resolves `Ok` having
    /// synthesised and played nothing more, and its requests are dropped, as is a sentence whose
    /// predecessors never arrived. A failure ends the reply (later sentences resolve `Ok`
    /// unspoken), so each reply reports once, and sentences before it still play.
    pub async fn speak_sentence_cloud<Y: Synthesizer, P: ClipPlayer>(
        &self,
        synth: &Y,
        player: &P,
        target: &SpeechTarget,
        request: &SentenceRequest,
    ) -> Result<(), CloudSpeakError> {
        let reply = self.enter(&request.reply_id);
        let index = request.index;
        let _finish = FinishOnDrop {
            reply: &reply,
            index,
        };
        if reply.is_dead() {
            return Ok(());
        }
        let spoken = if request.text.trim().is_empty() {
            None
        } else {
            if !reply.wait_turn(index, 1).await {
                return Ok(());
            }
            match reply
                .render(synth, target, &request.text, self.usage.as_ref())
                .await
            {
                Some(done) => Some(done),
                None => return Ok(()),
            }
        };

        if !reply.wait_turn(index, 0).await {
            return Ok(());
        }
        match spoken {
            None => Ok(()),
            Some(Err(failed)) => {
                reply.kill();
                log::warn!(
                    "gemini speech failed: code={} model={} status={:?} reason={}",
                    failed.error.code(),
                    failed.model,
                    failed.detail.status,
                    failed.detail.reason.as_deref().unwrap_or("none")
                );
                Err(failed.into())
            }
            Some(Ok(audio)) => player.play(request, &audio.clip).await.map_err(|error| {
                reply.kill();
                error.into()
            }),
        }
    }

    /// Speaks the fixed sample as sentence 0 of `reply_id` (take it from `fresh_audition_id`), so
    /// the model, errors and stop behave as in a reply.
    pub async fn audition<Y: Synthesizer, P: ClipPlayer>(
        &self,
        synth: &Y,
        player: &P,
        target: &SpeechTarget,
        session_id: &str,
        reply_id: &str,
    ) -> Result<(), CloudSpeakError> {
        let request = SentenceRequest {
            session_id: session_id.to_owned(),
            reply_id: reply_id.to_owned(),
            index: 0,
            text: AUDITION_SAMPLE.to_owned(),
            enabled: true,
        };
        self.speak_sentence_cloud(synth, player, target, &request)
            .await
    }
}

#[cfg(test)]
#[path = "cloud_speak.test.rs"]
mod tests;

#[cfg(test)]
#[path = "cloud_speak_usage.test.rs"]
mod usage_tests;
