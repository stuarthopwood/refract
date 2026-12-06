//! Wire types and codec for the sidecar protocol, version 1: one JSON object per line on stdin
//! (commands) and stdout (events). Every message carries `v`; commands carry a numeric `id` that
//! replies echo.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

use crate::PROTOCOL_VERSION;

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
            | Command::Shutdown { id } => *id,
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

/// Encodes `message` as one line ending in `\n`. Newlines inside strings are JSON-escaped, so the
/// result never spans two lines.
pub fn encode_line<T: Serialize>(message: &T) -> Result<String, ProtocolError> {
    let mut line = serde_json::to_string(&Envelope {
        v: PROTOCOL_VERSION,
        message,
    })
    .map_err(|e| ProtocolError::Malformed(e.to_string()))?;
    line.push('\n');
    Ok(line)
}

/// Decodes one line. The version is checked before the message shape so a newer peer's message is
/// reported as a version mismatch, and unknown fields are ignored so a newer peer may add some.
pub fn decode_line<T: DeserializeOwned>(line: &str) -> Result<T, ProtocolError> {
    let value: Value = serde_json::from_str(line.trim_end_matches(['\r', '\n']))
        .map_err(|e| ProtocolError::Malformed(e.to_string()))?;
    if !value.is_object() {
        return Err(ProtocolError::Malformed("not a JSON object".to_owned()));
    }
    match value.get("v") {
        Some(Value::Number(n)) if n.as_u64() == Some(u64::from(PROTOCOL_VERSION)) => {}
        Some(other) => {
            return Err(ProtocolError::UnsupportedVersion {
                found: other.to_string(),
            })
        }
        None => {
            return Err(ProtocolError::UnsupportedVersion {
                found: "missing".to_owned(),
            })
        }
    }
    serde_json::from_value(value).map_err(|e| ProtocolError::Malformed(e.to_string()))
}

#[cfg(test)]
#[path = "protocol.test.rs"]
mod tests;
