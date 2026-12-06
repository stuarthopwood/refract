//! The failure classes the renderer sees for voice input.

use refract_voice::protocol::ErrorCode;

/// The sidecar's `ErrorCode`s plus the three failures only the app can raise. The message is for
/// the polite live region and never carries transcript text.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum VoiceError {
    #[error("{0}")]
    ModelMissing(String),
    #[error("{0}")]
    ModelCorrupt(String),
    #[error("{0}")]
    MicUnavailable(String),
    #[error("{0}")]
    MicDisconnected(String),
    #[error("{0}")]
    MicSilent(String),
    #[error("{0}")]
    Busy(String),
    #[error("{0}")]
    Internal(String),
    #[error("{0}")]
    VoiceDisabled(String),
    #[error("{0}")]
    InsufficientSpace(String),
    #[error("{0}")]
    Network(String),
}

impl VoiceError {
    /// The `VoiceErrorCode` string the renderer matches on.
    pub fn code(&self) -> &'static str {
        match self {
            VoiceError::ModelMissing(_) => "model_missing",
            VoiceError::ModelCorrupt(_) => "model_corrupt",
            VoiceError::MicUnavailable(_) => "mic_unavailable",
            VoiceError::MicDisconnected(_) => "mic_disconnected",
            VoiceError::MicSilent(_) => "mic_silent",
            VoiceError::Busy(_) => "busy",
            VoiceError::Internal(_) => "internal",
            VoiceError::VoiceDisabled(_) => "voice-disabled",
            VoiceError::InsufficientSpace(_) => "insufficient-space",
            VoiceError::Network(_) => "network",
        }
    }

    pub fn from_sidecar(code: ErrorCode, message: String) -> Self {
        match code {
            ErrorCode::ModelMissing => VoiceError::ModelMissing(message),
            ErrorCode::ModelCorrupt => VoiceError::ModelCorrupt(message),
            ErrorCode::MicUnavailable => VoiceError::MicUnavailable(message),
            ErrorCode::MicDisconnected => VoiceError::MicDisconnected(message),
            ErrorCode::MicSilent => VoiceError::MicSilent(message),
            ErrorCode::Busy => VoiceError::Busy(message),
            ErrorCode::Internal => VoiceError::Internal(message),
        }
    }
}

#[cfg(test)]
#[path = "error.test.rs"]
mod tests;
