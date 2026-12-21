// Validates voice names and custom voice IDs before they reach a URL or a request body.

const CUSTOM_PREFIX: &str = "voice_";
const STATELESS_PREFIX: &str = "voicekey_";
const MAX_SUFFIX_CHARS: usize = 64;

/// Why a custom voice ID was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceIdError {
    /// Not `voice_` followed by 1 to 64 letters, digits, `_` or `-`.
    Malformed,
    /// A `voicekey_` stateless key: it expires in 7 days and is credential-like, so it is refused.
    Stateless,
}

impl VoiceIdError {
    /// The text shown to the user; it names `voice_` and refuses `voicekey_`.
    pub fn message(self) -> &'static str {
        match self {
            Self::Malformed => {
                "A custom voice ID starts with voice_ and has 1 to 64 letters, digits, - or _ after it."
            }
            Self::Stateless => {
                "Voice keys (voicekey_) are not accepted. Use the stored voice ID that starts with voice_."
            }
        }
    }
}

/// A well-formed stateful custom voice ID (`voice_...`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomVoiceId(String);

impl CustomVoiceId {
    /// Accepts only `voice_` plus 1 to 64 safe characters; no trimming, so the stored text is exact.
    pub fn parse(raw: &str) -> Result<Self, VoiceIdError> {
        if raw.starts_with(STATELESS_PREFIX) {
            return Err(VoiceIdError::Stateless);
        }
        let suffix = raw
            .strip_prefix(CUSTOM_PREFIX)
            .ok_or(VoiceIdError::Malformed)?;
        if suffix.is_empty() || suffix.len() > MAX_SUFFIX_CHARS || !suffix.chars().all(is_id_char) {
            return Err(VoiceIdError::Malformed);
        }
        Ok(Self(raw.to_owned()))
    }

    /// The validated ID text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

fn is_id_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-')
}

/// Whether `name` is 1 to 64 letters, digits, `_` or `-`: the shape of a prebuilt name, a custom
/// voice id or a voice key alike.
pub fn is_voice_name_shape(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(is_id_char)
}

/// Whether a saved main voice is kept as stored on load: a name shape, or any `voice_` or
/// `voicekey_` text of safe characters at any length, so a custom id past 64 characters is never
/// reset and the speak-time rule decides whether it is usable.
pub fn is_stored_voice_shape(voice: &str) -> bool {
    is_voice_name_shape(voice) || (is_custom_id(voice) && voice.chars().all(is_id_char))
}

/// A prebuilt voice name such as `Kore`: the name shape, and never a custom voice id or voice key,
/// so the catalog, the setters and the migration share one rule.
pub fn is_prebuilt_name(name: &str) -> bool {
    is_voice_name_shape(name) && !is_custom_id(name)
}

/// A custom voice id (`voice_...`) or a stateless voice key (`voicekey_...`): never a prebuilt name.
pub fn is_custom_id(id: &str) -> bool {
    id.starts_with(CUSTOM_PREFIX) || id.starts_with(STATELESS_PREFIX)
}

#[cfg(test)]
#[path = "voice_id.test.rs"]
mod tests;
