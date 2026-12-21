// Gemini cloud voice provider foundation: the API key, typed errors, the model-list client and
// provider resolution. The key never leaves Rust and never appears in any message or log.
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

pub mod audio;
pub mod client;
pub mod errors;
pub mod key_store;
pub mod live;
pub mod models;
pub mod resolve;
pub mod speech;
pub mod transcribe;
pub mod transcribe_http;
pub mod voice_id;
pub mod voices;
pub mod voices_http;

/// The three places a voice provider can be chosen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VoiceMode {
    Live,
    Dictation,
    Replies,
}

/// Where a mode's speech work runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VoiceProvider {
    Local,
    Gemini,
}

/// Live thinking level; `minimal` is the fast default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThinkingLevel {
    #[default]
    Minimal,
    Low,
    Medium,
    High,
}

const MAX_KEY_CHARS: usize = 512;

/// A Gemini API key. No `Serialize`, a redacted `Debug`, and zeroed when dropped.
pub struct ApiKey(String);

impl ApiKey {
    /// Trims, then accepts 1 to 512 characters with no control characters.
    pub fn new(raw: &str) -> Result<Self, &'static str> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("the key is empty");
        }
        if trimmed.chars().count() > MAX_KEY_CHARS {
            return Err("the key is longer than 512 characters");
        }
        if trimmed.chars().any(char::is_control) {
            return Err("the key contains control characters");
        }
        Ok(Self(trimmed.to_owned()))
    }

    /// The secret text, for the one place that puts it in a request header or the key store.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for ApiKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ApiKey(<redacted>)")
    }
}

impl Drop for ApiKey {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

/// A failed Gemini operation; every message is safe to show (no key, URL or raw body).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum GeminiError {
    #[error("Add a Gemini API key in Settings.")]
    MissingKey,
    #[error("Google rejected the Gemini API key.")]
    InvalidKey,
    #[error("Could not reach Google. Check your connection.")]
    Offline,
    #[error("Gemini is rate limited or out of quota. {reason}")]
    RateLimited { reason: String },
    #[error("Gemini returned an error (status {status}).")]
    Other { status: u16 },
    #[error("Gemini answered with a model list Refract could not read.")]
    MalformedResponse,
    #[error("Refract could not set up the connection to Gemini.")]
    ClientSetup,
    #[error("Windows Credential Manager is unavailable.")]
    KeyStore,
    #[error("Custom voices need a paid Gemini API tier (Tier 1 or higher for text to speech).")]
    CustomVoiceUnavailable,
    #[error("The voice component is out of date. Reinstall Refract.")]
    SidecarOutdated,
    #[error("Gemini returned audio Refract could not play.")]
    UnreadableAudio,
    #[error("Gemini returned more audio than Refract allows.")]
    AudioTooLarge,
    #[error("Gemini answered with a reply Refract could not read.")]
    UnreadableAnswer,
    #[error(
        "The voice list isn't loaded yet. Open Settings > Voice with a Gemini key to load it."
    )]
    VoiceListNotLoaded,
}

impl GeminiError {
    /// The wire code the renderer maps to its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::MissingKey => "gemini_missing_key",
            Self::InvalidKey => "gemini_invalid_key",
            Self::Offline => "gemini_offline",
            Self::RateLimited { .. } => "gemini_rate_limited",
            Self::Other { .. } | Self::MalformedResponse | Self::ClientSetup => "gemini_error",
            Self::KeyStore => "keystore_unavailable",
            Self::CustomVoiceUnavailable => "gemini_custom_voice_unavailable",
            Self::VoiceListNotLoaded => "gemini_voice_list_not_loaded",
            Self::SidecarOutdated => "gemini_sidecar_outdated",
            Self::UnreadableAudio | Self::AudioTooLarge | Self::UnreadableAnswer => "gemini_error",
        }
    }
}

#[cfg(test)]
#[path = "mod.test.rs"]
mod tests;
