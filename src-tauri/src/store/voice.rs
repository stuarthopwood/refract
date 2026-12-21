// Voice settings: input (on/off, push-to-talk chord, send-on-release) and spoken replies
// (on/off, the reply-voice clip's display name). Child module of `settings.rs` for the size cap.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
#[path = "voice_gemini.rs"]
mod voice_gemini;
#[path = "voice_gemini_voices.rs"]
mod voice_gemini_voices;
pub use voice_gemini::{
    validate_live_voice, validate_model, validate_persona, VoiceGeminiSettings,
};
pub use voice_gemini_voices::{
    validate_display_name, CustomVoice, CustomVoiceStatus, MAX_CUSTOM_VOICES,
};

use super::{Settings, SettingsStore};

pub(super) const ENABLED_KEY: &str = "voiceInputEnabled";
pub(super) const CHORD_KEY: &str = "voicePushToTalkKey";
pub(super) const SEND_KEY: &str = "voiceSendOnRelease";
pub(super) const RECORDING_STYLE_KEY: &str = "voiceRecordingStyle";
pub(super) const REPLIES_KEY: &str = "voiceRepliesEnabled";
pub(super) const CLIP_KEY: &str = "voiceReplyClip";

/// Whether `key` is one of the voice settings this module parses, so it stays out of `extra`.
pub(super) fn owns(key: &str) -> bool {
    [
        ENABLED_KEY,
        CHORD_KEY,
        SEND_KEY,
        RECORDING_STYLE_KEY,
        REPLIES_KEY,
        CLIP_KEY,
    ]
    .contains(&key)
        || voice_gemini::owns(key)
}

/// Moves an older settings file onto the single saved voice before anything reads it.
pub(super) fn migrate(object: &mut Map<String, Value>) {
    voice_gemini_voices::migrate_replies_voice(object);
}

/// The longest clip display name a file system allows.
const MAX_CLIP_NAME: usize = 255;

pub const DEFAULT_CHORD: &str = "Ctrl+Shift+Space";

/// How dictation starts and stops: a click or chord press toggles it, or the key is held.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecordingStyle {
    #[default]
    Click,
    Hold,
}

impl RecordingStyle {
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "click" => Some(Self::Click),
            "hold" => Some(Self::Hold),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Click => "click",
            Self::Hold => "hold",
        }
    }
}

/// All six travel flat in `Settings`, under their own keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct VoiceSettings {
    #[serde(rename = "voiceInputEnabled")]
    pub input_enabled: bool,
    #[serde(rename = "voicePushToTalkKey")]
    pub push_to_talk_key: String,
    #[serde(rename = "voiceSendOnRelease")]
    pub send_on_release: bool,
    #[serde(rename = "voiceRecordingStyle")]
    pub recording_style: RecordingStyle,
    #[serde(rename = "voiceRepliesEnabled")]
    pub replies_enabled: bool,
    /// The chosen clip's file name only; the copy itself lives at `voice/reference/voice.wav`.
    #[serde(rename = "voiceReplyClip")]
    pub reply_clip: Option<String>,
    /// Gemini provider, model, thinking level and persona.
    #[serde(flatten)]
    pub gemini: VoiceGeminiSettings,
}

impl Default for VoiceSettings {
    fn default() -> Self {
        Self {
            input_enabled: false,
            push_to_talk_key: DEFAULT_CHORD.to_string(),
            send_on_release: false,
            recording_style: RecordingStyle::default(),
            replies_enabled: false,
            reply_clip: None,
            gemini: VoiceGeminiSettings::default(),
        }
    }
}

/// Modifier names in the only order a chord may list them.
const MODIFIERS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Meta"];

/// Keys the composer or window already owns, plus the physical modifier keys (a modifier is not
/// the chord's key).
const RESERVED_KEYS: [&str; 12] = [
    "Escape",
    "Enter",
    "NumpadEnter",
    "Tab",
    "ControlLeft",
    "ControlRight",
    "ShiftLeft",
    "ShiftRight",
    "AltLeft",
    "AltRight",
    "MetaLeft",
    "MetaRight",
];

/// A chord is `Ctrl+Alt+Shift+Meta`-ordered modifiers (at least one, no repeats) then one
/// `KeyboardEvent.code`-style key. A bare key is refused so ordinary typing never records.
pub fn validate_chord(chord: &str) -> Result<(), &'static str> {
    let mut parts: Vec<&str> = chord.split('+').collect();
    let key = parts.pop().unwrap_or_default();
    if parts.is_empty() {
        return Err("needs at least one modifier before the key");
    }
    let mut next_modifier = 0;
    for part in &parts {
        match MODIFIERS[next_modifier..].iter().position(|m| m == part) {
            Some(offset) => next_modifier += offset + 1,
            None => {
                return Err("modifiers must be Ctrl, Alt, Shift, Meta in that order, once each")
            }
        }
    }
    let key_is_code = !key.is_empty()
        && key.len() <= 24
        && key.starts_with(|c: char| c.is_ascii_alphabetic())
        && key.chars().all(|c| c.is_ascii_alphanumeric());
    if !key_is_code || MODIFIERS.contains(&key) {
        return Err("needs one key such as Space, KeyD or F9 after the modifiers");
    }
    if RESERVED_KEYS.contains(&key) {
        return Err("cannot use Escape, Enter, Tab or a modifier key");
    }
    Ok(())
}

/// A clip name is a bare file name: non-empty, at most 255 characters, no path separator.
pub fn is_valid_clip_name(name: &str) -> bool {
    !name.is_empty() && name.chars().count() <= MAX_CLIP_NAME && !name.contains(['/', '\\'])
}

/// A missing or wrong-typed value, or a stored chord that no longer validates, reads as its default.
pub(super) fn parse(object: &Map<String, Value>) -> VoiceSettings {
    let defaults = VoiceSettings::default();
    VoiceSettings {
        input_enabled: object
            .get(ENABLED_KEY)
            .and_then(Value::as_bool)
            .unwrap_or(defaults.input_enabled),
        push_to_talk_key: object
            .get(CHORD_KEY)
            .and_then(Value::as_str)
            .filter(|chord| validate_chord(chord).is_ok())
            .map_or(defaults.push_to_talk_key, str::to_string),
        send_on_release: object
            .get(SEND_KEY)
            .and_then(Value::as_bool)
            .unwrap_or(defaults.send_on_release),
        recording_style: object
            .get(RECORDING_STYLE_KEY)
            .and_then(Value::as_str)
            .and_then(RecordingStyle::from_name)
            .unwrap_or(defaults.recording_style),
        replies_enabled: object
            .get(REPLIES_KEY)
            .and_then(Value::as_bool)
            .unwrap_or(defaults.replies_enabled),
        reply_clip: object
            .get(CLIP_KEY)
            .and_then(Value::as_str)
            .filter(|name| is_valid_clip_name(name))
            .map(str::to_string),
        gemini: voice_gemini::parse(object),
    }
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &VoiceSettings) {
    map.insert(ENABLED_KEY.to_string(), Value::Bool(settings.input_enabled));
    map.insert(
        CHORD_KEY.to_string(),
        Value::from(settings.push_to_talk_key.as_str()),
    );
    map.insert(SEND_KEY.to_string(), Value::Bool(settings.send_on_release));
    map.insert(
        RECORDING_STYLE_KEY.to_string(),
        Value::from(settings.recording_style.name()),
    );
    map.insert(
        REPLIES_KEY.to_string(),
        Value::Bool(settings.replies_enabled),
    );
    map.insert(
        CLIP_KEY.to_string(),
        settings
            .reply_clip
            .as_deref()
            .map_or(Value::Null, Value::from),
    );
    voice_gemini::write(map, &settings.gemini);
}

impl SettingsStore {
    /// `settings.setVoiceInputEnabled`: the caller has checked the model is on disk.
    pub async fn set_voice_input_enabled(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.input_enabled = enabled;
        self.persist_whole(next).await
    }

    /// `settings.setVoicePushToTalkKey`: the caller has validated the chord.
    pub async fn set_voice_push_to_talk_key(&mut self, chord: String) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.push_to_talk_key = chord;
        self.persist_whole(next).await
    }

    /// `settings.setVoiceSendOnRelease`.
    pub async fn set_voice_send_on_release(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.send_on_release = enabled;
        self.persist_whole(next).await
    }

    /// `settings.setVoiceRecordingStyle`.
    pub async fn set_voice_recording_style(
        &mut self,
        style: RecordingStyle,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.recording_style = style;
        self.persist_whole(next).await
    }

    /// `settings.setVoiceRepliesEnabled`: the caller has checked the model.
    pub async fn set_voice_replies_enabled(&mut self, enabled: bool) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.replies_enabled = enabled;
        self.persist_whole(next).await
    }

    /// A new clip (`Some`, a bare file name) or none. Dropping the clip leaves spoken replies on,
    /// since the default voice then speaks.
    pub async fn set_voice_reply_clip(
        &mut self,
        name: Option<String>,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.reply_clip = name;
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "voice.test.rs"]
mod tests;
