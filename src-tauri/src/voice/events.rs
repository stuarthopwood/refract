//! What the recording manager reports; the IPC layer turns these into renderer events.

use serde::Serialize;

use super::error::VoiceError;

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
