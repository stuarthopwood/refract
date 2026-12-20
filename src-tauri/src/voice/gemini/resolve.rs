// Decides whether a mode runs on Gemini or locally. Pure: it never touches the network or the key.
use super::{GeminiError, VoiceProvider};

/// The effective provider for one request. `saved` is the mode's saved choice, `key_set` whether
/// a key is stored, `local_once` the renderer's "Use local this time" flag.
pub fn resolve_provider(
    saved: Option<VoiceProvider>,
    key_set: bool,
    local_once: bool,
) -> Result<VoiceProvider, GeminiError> {
    if local_once {
        return Ok(VoiceProvider::Local);
    }
    match (saved, key_set) {
        (Some(VoiceProvider::Local), _) | (None, false) => Ok(VoiceProvider::Local),
        (Some(VoiceProvider::Gemini), true) | (None, true) => Ok(VoiceProvider::Gemini),
        (Some(VoiceProvider::Gemini), false) => Err(GeminiError::MissingKey),
    }
}

/// Whether one voice mode can run, and if not, why.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Readiness {
    Ready,
    LocalModelMissing,
    GeminiKeyMissing,
}

/// Readiness of a mode from its saved choice. Gemini with a saved key needs no local model; the
/// local provider needs its own verified one. `key_set` is presence only, never the key.
pub fn voice_readiness(
    saved: Option<VoiceProvider>,
    key_set: bool,
    local_model_ready: bool,
) -> Readiness {
    match resolve_provider(saved, key_set, false) {
        Ok(VoiceProvider::Gemini) => Readiness::Ready,
        Ok(VoiceProvider::Local) if local_model_ready => Readiness::Ready,
        Ok(VoiceProvider::Local) => Readiness::LocalModelMissing,
        Err(_) => Readiness::GeminiKeyMissing,
    }
}

#[cfg(test)]
#[path = "resolve.test.rs"]
mod tests;
