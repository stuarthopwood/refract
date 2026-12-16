//! Spoken replies Gemini voices (#2932): each sentence is synthesised, then handed to the sidecar's
//! player in sentence order. Synthesis of later sentences overlaps the earlier ones; playback never
//! does, and a stopped reply stops asking Gemini for more.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::{json, Value};
use tokio::sync::watch;

use super::error::VoiceError;
use super::gemini::audio::AudioClip;
use super::gemini::client::GeminiClient;
use super::gemini::speech::{SpeechAudio, SpeechTransport};
use super::gemini::{GeminiError, VoiceMode};
use super::spawn::Spawner;
use super::speak::SpeakManager;

/// The prebuilt voice a Replies request uses when the user has chosen none.
pub const DEFAULT_REPLIES_VOICE: &str = "Kore";
/// The one sentence the audition button speaks.
pub const AUDITION_SAMPLE: &str = "This is how your replies will sound.";
/// Replies remembered at once; the oldest is forgotten, as a reply is short-lived.
const MAX_REPLIES: usize = 32;

/// Where one sentence's text becomes audio.
#[allow(async_fn_in_trait)]
pub trait Synthesizer {
    /// Speaks `text` with `voice` on `model`.
    async fn render(&self, model: &str, voice: &str, text: &str)
        -> Result<SpeechAudio, GeminiError>;
}

impl<T: SpeechTransport> Synthesizer for GeminiClient<T> {
    async fn render(
        &self,
        model: &str,
        voice: &str,
        text: &str,
    ) -> Result<SpeechAudio, GeminiError> {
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
    #[error(transparent)]
    Gemini(#[from] GeminiError),
    #[error(transparent)]
    Voice(#[from] VoiceError),
}

impl CloudSpeakError {
    /// The wire code the renderer maps to its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Gemini(error) => error.code(),
            Self::Voice(error) => error.code(),
        }
    }
}

/// The `voice-gemini-error` event body for a failed reply sentence; `text` lets the renderer
/// offer "Use local this time". The messages are already free of the key.
pub fn gemini_error_payload(error: &CloudSpeakError, reply_id: &str, text: &str) -> Value {
    json!({
        "mode": VoiceMode::Replies,
        "code": error.code(),
        "message": error.to_string(),
        "replyId": reply_id,
        "text": text,
    })
}

/// A reply's turn counter: sentence `n` plays once `n` sentences before it are done.
#[derive(Default)]
struct Turn {
    next: u32,
    dead: bool,
}

struct Reply {
    id: String,
    turn: watch::Sender<Turn>,
}

impl Reply {
    fn is_dead(&self) -> bool {
        self.turn.borrow().dead
    }

    fn kill(&self) {
        self.turn.send_modify(|turn| turn.dead = true);
    }

    fn finish(&self, index: u32) {
        self.turn
            .send_modify(|turn| turn.next = turn.next.max(index + 1));
    }
}

/// Advances the reply's turn when dropped, so a sentence cancelled mid-play frees the next one.
struct FinishOnDrop<'a> {
    reply: &'a Reply,
    index: u32,
}

impl Drop for FinishOnDrop<'_> {
    fn drop(&mut self) {
        self.reply.finish(self.index);
    }
}

/// The Gemini spoken-reply pipeline's state: which replies are in flight and which were stopped.
#[derive(Default)]
pub struct CloudSpeaker {
    replies: Mutex<VecDeque<Arc<Reply>>>,
}

impl CloudSpeaker {
    /// A speaker with no replies yet.
    pub fn new() -> Self {
        Self::default()
    }

    fn reply(&self, reply_id: &str) -> Arc<Reply> {
        let mut replies = self.replies.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(found) = replies.iter().find(|reply| reply.id == reply_id) {
            return Arc::clone(found);
        }
        let reply = Arc::new(Reply {
            id: reply_id.to_owned(),
            turn: watch::channel(Turn::default()).0,
        });
        if replies.len() == MAX_REPLIES {
            replies.pop_front();
        }
        replies.push_back(Arc::clone(&reply));
        reply
    }

    /// Stops one reply: its sentences still waiting are dropped and none is synthesised after.
    /// Works for a reply not yet seen, so a late first sentence is refused too.
    pub fn stop_reply(&self, reply_id: &str) {
        self.reply(reply_id).kill();
    }

    /// Stops every reply in flight (barge-in, or the stop button).
    pub fn stop_all(&self) {
        let replies = self.replies.lock().unwrap_or_else(PoisonError::into_inner);
        for reply in replies.iter() {
            reply.kill();
        }
    }

    /// A reply ID no reply or earlier audition shares.
    pub fn fresh_audition_id() -> String {
        format!("audition-{}", uuid::Uuid::new_v4())
    }

    /// Speaks one sentence. Sentences of a reply play in index order whatever order their
    /// synthesis finishes in; a stopped reply resolves `Ok` having synthesised and played
    /// nothing more. A failure ends the reply (later sentences resolve `Ok` unspoken), so each
    /// reply reports once, and sentences before it still play.
    pub async fn speak_sentence_cloud<Y: Synthesizer, P: ClipPlayer>(
        &self,
        synth: &Y,
        player: &P,
        target: &SpeechTarget,
        request: &SentenceRequest,
    ) -> Result<(), CloudSpeakError> {
        let reply = self.reply(&request.reply_id);
        if reply.is_dead() {
            return Ok(());
        }
        let spoken = if request.text.trim().is_empty() {
            None
        } else {
            Some(
                synth
                    .render(&target.model, target.voice(), &request.text)
                    .await,
            )
        };

        let mut waiter = reply.turn.subscribe();
        let index = request.index;
        let waited = waiter
            .wait_for(|turn| turn.dead || turn.next >= index)
            .await;
        let dead = match waited {
            Ok(turn) => turn.dead,
            Err(_) => true,
        };
        if dead {
            return Ok(());
        }
        let _finish = FinishOnDrop {
            reply: &reply,
            index,
        };
        match spoken {
            None => Ok(()),
            Some(Err(error)) => {
                reply.kill();
                Err(error.into())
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
