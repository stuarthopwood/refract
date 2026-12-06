//! The failure classes the renderer sees for voice input.

use refract_voice::protocol::ErrorCode;

/// The sidecar's `ErrorCode`s plus the failures only the app can raise. The message is for
/// the polite live region and never carries transcript or reply text.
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
    #[error("{0}")]
    TtsModelMissing(String),
    #[error("{0}")]
    TtsModelCorrupt(String),
    #[error("{0}")]
    ClipMissing(String),
    #[error("{0}")]
    ClipInvalid(String),
    #[error("{0}")]
    AudioOutputUnavailable(String),
    #[error("{0}")]
    NotPersonalAgent(String),
    #[error("{0}")]
    RepliesDisabled(String),
    #[error("{0}")]
    RecordingActive(String),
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
            VoiceError::TtsModelMissing(_) => "tts_model_missing",
            VoiceError::TtsModelCorrupt(_) => "tts_model_corrupt",
            VoiceError::ClipMissing(_) => "clip_missing",
            VoiceError::ClipInvalid(_) => "clip_invalid",
            VoiceError::AudioOutputUnavailable(_) => "audio_output_unavailable",
            VoiceError::NotPersonalAgent(_) => "not-personal-agent",
            VoiceError::RepliesDisabled(_) => "replies-disabled",
            VoiceError::RecordingActive(_) => "recording-active",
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
            ErrorCode::TtsModelMissing => VoiceError::TtsModelMissing(message),
            ErrorCode::TtsModelCorrupt => VoiceError::TtsModelCorrupt(message),
            ErrorCode::ClipMissing => VoiceError::ClipMissing(message),
            ErrorCode::ClipInvalid => VoiceError::ClipInvalid(message),
            ErrorCode::AudioOutputUnavailable => VoiceError::AudioOutputUnavailable(message),
        }
    }
}

#[cfg(test)]
#[path = "error.test.rs"]
mod tests;
