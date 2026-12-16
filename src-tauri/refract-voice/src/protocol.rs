//! Wire types and codec for the sidecar protocol: one JSON object per line on stdin (commands)
//! and stdout (events). Every message carries `v` (1, or 2 with spoken replies); commands carry a
//! numeric `id` that replies echo.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

use crate::{MIN_PROTOCOL_VERSION, PROTOCOL_VERSION};

/// Failure classes the sidecar reports to the app in an `error` event.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    ModelMissing,
    ModelCorrupt,
    MicUnavailable,
    MicDisconnected,
    MicSilent,
    Busy,
    Internal,
    TtsModelMissing,
    TtsModelCorrupt,
    ClipMissing,
    ClipInvalid,
    AudioOutputUnavailable,
}

/// One input device, as listed by a `devices` reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

/// App to sidecar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    Load {
        id: u64,
        model_dir: String,
        threads: u32,
    },
    Start {
        id: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        device_id: Option<String>,
    },
    Stop {
        id: u64,
    },
    Cancel {
        id: u64,
    },
    Devices {
        id: u64,
    },
    Shutdown {
        id: u64,
    },
    /// Loads the text-to-speech model and encodes the reference clip (version 2).
    #[serde(rename = "loadTts")]
    LoadTts {
        id: u64,
        dir: String,
        clip: String,
        threads: u32,
    },
    /// Queues one sentence for speech (version 2).
    Speak {
        id: u64,
        reply_id: String,
        index: u32,
        text: String,
    },
    /// Drops the queue and silences playback; always answered by `speakDone` (version 2).
    #[serde(rename = "speakStop")]
    SpeakStop {
        id: u64,
    },
    /// Asks for the sidecar's protocol version (version 4); an older sidecar answers with an
    /// `unsupported protocol version` error instead.
    Hello,
    /// Starts streaming the microphone as 16 kHz mono PCM16 `captureChunk` events (version 4).
    #[serde(rename = "captureStream")]
    CaptureStream {
        id: u64,
    },
    /// Stops the stream and releases the device; answered by `captureStreamStopped` (version 4).
    #[serde(rename = "captureStreamStop")]
    CaptureStreamStop {
        id: u64,
    },
    /// Queues base64 PCM16 24 kHz mono audio for playback (version 4).
    #[serde(rename = "playPcm")]
    PlayPcm {
        id: u64,
        pcm: String,
    },
    /// Drops queued playback at once, for barge-in (version 4).
    #[serde(rename = "playStop")]
    PlayStop {
        id: u64,
    },
}

impl Command {
    /// The id a reply to this command must echo.
    pub fn id(&self) -> u64 {
        match self {
            Command::Load { id, .. }
            | Command::Start { id, .. }
            | Command::Stop { id }
            | Command::Cancel { id }
            | Command::Devices { id }
            | Command::Shutdown { id }
            | Command::LoadTts { id, .. }
            | Command::Speak { id, .. }
            | Command::SpeakStop { id }
            | Command::CaptureStream { id }
            | Command::CaptureStreamStop { id }
            | Command::PlayPcm { id, .. }
            | Command::PlayStop { id } => *id,
            // `hello` carries no id, so nothing is echoed back.
            Command::Hello => 0,
        }
    }
}

/// Sidecar to app.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    Ready {
        id: u64,
        load_ms: u64,
    },
    Level {
        rms: f32,
    },
    Transcript {
        id: u64,
        text: String,
        audio_ms: u64,
        infer_ms: u64,
    },
    Devices {
        id: u64,
        list: Vec<DeviceInfo>,
    },
    Error {
        #[serde(skip_serializing_if = "Option::is_none")]
        id: Option<u64>,
        code: ErrorCode,
        message: String,
    },
    #[serde(rename = "ttsReady")]
    TtsReady {
        id: u64,
        load_ms: u64,
        sample_rate: u32,
    },
    #[serde(rename = "speakStarted")]
    SpeakStarted {
        reply_id: String,
        index: u32,
        first_audio_ms: u64,
    },
    #[serde(rename = "speakDone")]
    SpeakDone {
        reply_id: String,
        index: u32,
        reason: SpeakDoneReason,
        audio_ms: u64,
        infer_ms: u64,
    },
    #[serde(rename = "hello")]
    Hello {
        version: u32,
    },
    #[serde(rename = "captureStreaming")]
    CaptureStreaming {
        id: u64,
    },
    /// `pcm` is base64 of about 40 ms of 16 kHz mono PCM16LE; `seq` counts up from 0 per stream.
    #[serde(rename = "captureChunk")]
    CaptureChunk {
        id: u64,
        seq: u64,
        pcm: String,
    },
    #[serde(rename = "captureStreamStopped")]
    CaptureStreamStopped {
        id: u64,
    },
}

/// How a sentence ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpeakDoneReason {
    Finished,
    Stopped,
    Error,
}

/// A line that could not be turned into a message.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ProtocolError {
    #[error("malformed message: {0}")]
    Malformed(String),
    #[error("unsupported protocol version: {found}")]
    UnsupportedVersion { found: String },
}

impl ProtocolError {
    /// Every protocol failure is the sidecar's or the app's own fault, never the user's.
    pub fn code(&self) -> ErrorCode {
        ErrorCode::Internal
    }
}

#[derive(Serialize)]
struct Envelope<'a, T> {
    v: u32,
    #[serde(flatten)]
    message: &'a T,
}

/// Encodes `message` as one line ending in `\n`, at the current protocol version.
pub fn encode_line<T: Serialize>(message: &T) -> Result<String, ProtocolError> {
    encode_line_at(message, PROTOCOL_VERSION)
}

/// Encodes `message` at `version`, so a reply can carry the version of the command it answers.
/// Newlines inside strings are JSON-escaped, so the result never spans two lines.
pub fn encode_line_at<T: Serialize>(message: &T, version: u32) -> Result<String, ProtocolError> {
    let mut line = serde_json::to_string(&Envelope {
        v: version,
        message,
    })
    .map_err(|e| ProtocolError::Malformed(e.to_string()))?;
    line.push('\n');
    Ok(line)
}

/// Decodes one line. The version is checked before the message shape so a newer peer's message is
/// reported as a version mismatch, and unknown fields are ignored so a newer peer may add some.
pub fn decode_line<T: DeserializeOwned>(line: &str) -> Result<T, ProtocolError> {
    decode_versioned(line).map(|(_, message)| message)
}

/// Like `decode_line`, also returning the version the peer sent.
pub fn decode_versioned<T: DeserializeOwned>(line: &str) -> Result<(u32, T), ProtocolError> {
    let value: Value = serde_json::from_str(line.trim_end_matches(['\r', '\n']))
        .map_err(|e| ProtocolError::Malformed(e.to_string()))?;
    if !value.is_object() {
        return Err(ProtocolError::Malformed("not a JSON object".to_owned()));
    }
    let version = match value.get("v") {
        Some(Value::Number(n)) => n
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| (MIN_PROTOCOL_VERSION..=PROTOCOL_VERSION).contains(v)),
        _ => None,
    };
    let Some(version) = version else {
        return Err(ProtocolError::UnsupportedVersion {
            found: value
                .get("v")
                .map_or_else(|| "missing".to_owned(), Value::to_string),
        });
    };
    serde_json::from_value(value)
        .map(|message| (version, message))
        .map_err(|e| ProtocolError::Malformed(e.to_string()))
}

#[cfg(test)]
#[path = "protocol.test.rs"]
mod tests;
