// One Gemini Live conversation: the public surface. The loop that drives it is in `session_loop.rs`;
// every collaborator sits behind a trait, so the whole conversation runs against fakes.
//
// Two facts the renderer contract does not spell out:
// - `DelegateSent.message_id` is the Gemini function-call id: `Delegate::ask` returns only the reply
//   text, so the id of the forwarded chat message is not visible here.
// - Dropping the `LiveHandle` ends the conversation like `stop()` does, so a lost handle can never
//   leave the microphone open.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tokio::sync::{watch, Notify};

use super::audio::LiveAudio;
use super::clock::{BoxFuture, Clock};
use super::delegate::Delegate;
use super::errors::LiveFailure;
use super::session_loop::Session;
use super::transport::LiveTransport;
use super::turns::VoiceTurnSink;
use super::usage::UsageSink;
use crate::store::voice_turns::VoiceTurn;

/// Receives what the conversation shows the user; the IPC layer turns each into a `voice:*` event.
pub trait LiveEvents: Send + Sync {
    fn emit(&self, event: LiveEvent);
}

#[derive(Debug, Clone, PartialEq)]
pub enum LiveEvent {
    State {
        session_id: String,
        phase: LivePhase,
        provider: LiveProvider,
    },
    Error {
        session_id: String,
        code: String,
        message: String,
        can_use_local: bool,
    },
    Notice {
        session_id: String,
        kind: LiveNoticeKind,
        message: String,
    },
    TurnAdded {
        session_id: String,
        turn: VoiceTurn,
    },
    DelegateSent {
        session_id: String,
        message_id: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LivePhase {
    Starting,
    Listening,
    Thinking,
    Speaking,
    Ended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LiveProvider {
    Gemini,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LiveNoticeKind {
    IdleTimeout,
    Limit,
}

/// Opens one socket; the API key lives inside the factory and nowhere else.
pub type TransportFactory =
    Arc<dyn Fn() -> BoxFuture<'static, Result<Box<dyn LiveTransport>, LiveFailure>> + Send + Sync>;

pub struct LiveDeps {
    pub transport: TransportFactory,
    pub audio: Arc<dyn LiveAudio>,
    pub clock: Arc<dyn Clock>,
    pub delegate: Arc<dyn Delegate>,
    pub turns: Arc<dyn VoiceTurnSink>,
    pub usage: Option<Arc<dyn UsageSink>>,
    pub events: Arc<dyn LiveEvents>,
}

pub struct LiveParams {
    pub session_id: String,
    pub model: String,
    pub voice: String,
    pub thinking_level: String,
    pub persona: Option<String>,
}

/// A stop request that is never lost, even when it lands while the session is busy elsewhere.
#[derive(Default)]
pub(super) struct Stop {
    requested: AtomicBool,
    wake: Notify,
}

impl Stop {
    fn request(&self) {
        self.requested.store(true, Ordering::SeqCst);
        // A stored permit wakes the session even if it is not waiting yet.
        self.wake.notify_one();
    }

    pub(super) async fn requested(&self) {
        loop {
            if self.requested.load(Ordering::SeqCst) {
                return;
            }
            self.wake.notified().await;
        }
    }
}

/// The running conversation.
pub struct LiveHandle {
    stop: Arc<Stop>,
    done: watch::Receiver<bool>,
}

impl LiveHandle {
    /// Ends the conversation and returns once the microphone and socket are released.
    pub async fn stop(&self) {
        self.stop.request();
        let mut done = self.done.clone();
        let _ = done.wait_for(|finished| *finished).await;
    }

    pub fn is_active(&self) -> bool {
        !*self.done.borrow()
    }
}

impl Drop for LiveHandle {
    fn drop(&mut self) {
        self.stop.request();
    }
}

/// Starts a conversation on the tokio runtime; `State Starting` is emitted before this returns.
pub fn start_live(params: LiveParams, deps: LiveDeps) -> LiveHandle {
    deps.events.emit(LiveEvent::State {
        session_id: params.session_id.clone(),
        phase: LivePhase::Starting,
        provider: LiveProvider::Gemini,
    });
    let stop = Arc::new(Stop::default());
    let (finished, done) = watch::channel(false);
    let session = Session::new(params, deps, stop.clone());
    tokio::spawn(async move {
        session.run().await;
        finished.send_replace(true);
    });
    LiveHandle { stop, done }
}

#[cfg(test)]
#[path = "session.test.rs"]
mod tests;
