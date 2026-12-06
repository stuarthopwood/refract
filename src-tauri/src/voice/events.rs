//! What the recording manager reports; the IPC layer turns these into renderer events.

use serde::Serialize;

use super::error::VoiceError;
use crate::events::{VOICE_SPEAK_ERROR, VOICE_SPEAK_STATE};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Listening,
    Transcribing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingInfo {
    pub session_id: String,
    pub started_at: u64,
    pub phase: Phase,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Outcome {
    Cancelled,
    TooShort,
    Empty,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VoiceEvent {
    /// The recording part of the status changed; the sink adds what it knows about the model.
    State(Option<RecordingInfo>),
    Transcript {
        session_id: String,
        text: String,
        audio_ms: u64,
        infer_ms: u64,
    },
    Outcome {
        session_id: String,
        kind: Outcome,
    },
    Error {
        session_id: Option<String>,
        error: VoiceError,
    },
}

/// Called while the manager's lock is held, so events keep their order; it must not call back in.
pub trait EventSink: Send + Sync + 'static {
    fn emit(&self, event: VoiceEvent);
}

/// What the speech manager reports for a spoken reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SpeakEvent {
    /// `speaking` is false when the queue drained, was stopped, or failed.
    State {
        session_id: String,
        reply_id: String,
        speaking: bool,
    },
    Error {
        session_id: String,
        reply_id: String,
        error: VoiceError,
    },
}

impl SpeakEvent {
    /// The renderer event name and payload; the message never carries reply text.
    pub fn to_wire(&self) -> (&'static str, serde_json::Value) {
        match self {
            SpeakEvent::State {
                session_id,
                reply_id,
                speaking,
            } => (
                VOICE_SPEAK_STATE,
                serde_json::json!({
                    "sessionId": session_id,
                    "replyId": reply_id,
                    "state": if *speaking { "speaking" } else { "idle" },
                }),
            ),
            SpeakEvent::Error {
                session_id,
                reply_id,
                error,
            } => (
                VOICE_SPEAK_ERROR,
                serde_json::json!({
                    "sessionId": session_id,
                    "replyId": reply_id,
                    "code": error.code(),
                    "message": error.to_string(),
                }),
            ),
        }
    }
}

/// Called without any manager lock held.
pub trait SpeakSink: Send + Sync + 'static {
    fn emit(&self, event: SpeakEvent);
}
