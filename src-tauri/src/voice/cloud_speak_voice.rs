// The speak-time voice rule: the one saved main voice is spoken as saved, or as Orus for that call
// when it cannot be. The stored value is never touched, and a log line names only the reason.
use crate::voice::gemini::voice_id::{is_voice_name_shape, CustomVoiceId};

/// The prebuilt voice spoken when the saved one cannot be used, and when none is saved.
pub const DEFAULT_REPLIES_VOICE: &str = "Orus";

const CUSTOM_PREFIX: &str = "voice_";
const STATELESS_PREFIX: &str = "voicekey_";

/// Why the saved main voice is not spoken as saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceFallback {
    /// Not a prebuilt name of 1 to 64 letters, digits, `_` or `-`, nor a valid `voice_` id.
    Malformed,
    /// A `voice_` id that is not among the stored custom voices.
    UnsavedCustom,
    /// A `voicekey_` key: it expires and is credential-like, so it is never sent as a voice.
    CredentialLike,
    /// A prebuilt name the fetched voice list does not hold.
    NotInCatalog,
}

impl VoiceFallback {
    /// Fixed text for a log line; it never holds the voice itself.
    pub fn reason(self) -> &'static str {
        match self {
            Self::Malformed => "malformed",
            Self::UnsavedCustom => "unsaved custom id",
            Self::CredentialLike => "credential-like key",
            Self::NotInCatalog => "not in catalog",
        }
    }
}

/// The voice to speak with and, when it is not `stored`, why. `saved_custom` holds the stored
/// custom voice ids; `catalog` is the last fetched prebuilt list, `None` when none was fetched, in
/// which case a well-formed name is used as is.
pub fn resolve_speak_voice<'a>(
    stored: &'a str,
    saved_custom: &[&str],
    catalog: Option<&[String]>,
) -> (&'a str, Option<VoiceFallback>) {
    let refused = |why| (DEFAULT_REPLIES_VOICE, Some(why));
    if stored.starts_with(STATELESS_PREFIX) {
        return refused(VoiceFallback::CredentialLike);
    }
    if stored.starts_with(CUSTOM_PREFIX) {
        if CustomVoiceId::parse(stored).is_err() {
            return refused(VoiceFallback::Malformed);
        }
        return if saved_custom.contains(&stored) {
            (stored, None)
        } else {
            refused(VoiceFallback::UnsavedCustom)
        };
    }
    if !is_voice_name_shape(stored) {
        return refused(VoiceFallback::Malformed);
    }
    match catalog {
        Some(names) if !names.iter().any(|name| name == stored) => {
            refused(VoiceFallback::NotInCatalog)
        }
        _ => (stored, None),
    }
}

/// The warning for a fallback: the reason only, so a stored key can never reach a log.
pub fn fallback_log_line(why: VoiceFallback) -> String {
    format!(
        "voice: the saved voice is not usable ({}); speaking {DEFAULT_REPLIES_VOICE} for this call",
        why.reason()
    )
}

#[cfg(test)]
#[path = "cloud_speak_voice.test.rs"]
mod tests;
