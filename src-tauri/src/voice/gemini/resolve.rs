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

/// Runs `make` (which builds a client) only when the mode resolves to Gemini, so no client ever
/// exists for a local or key-less request.
pub fn client_if_gemini<C>(
    saved: Option<VoiceProvider>,
    key_set: bool,
    local_once: bool,
    make: impl FnOnce() -> C,
) -> Result<Option<C>, GeminiError> {
    Ok(match resolve_provider(saved, key_set, local_once)? {
        VoiceProvider::Gemini => Some(make()),
        VoiceProvider::Local => None,
    })
}

#[cfg(test)]
#[path = "resolve.test.rs"]
mod tests;
