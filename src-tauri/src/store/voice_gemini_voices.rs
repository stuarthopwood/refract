// Custom Gemini voices the user stored (a voice ID and a label) and the voice spoken replies use.
// Only stateful `voice_` IDs are kept: a `voicekey_` token expires and is credential-like.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::voice::gemini::voice_id::{is_custom_id, is_prebuilt_name, CustomVoiceId};

use super::super::{Settings, SettingsStore};
use super::voice_gemini::{DEFAULT_LIVE_VOICE, FALLBACK_KEY, VOICE_KEY};
use super::{validate_live_voice, VoiceGeminiSettings};

pub(super) const CUSTOM_VOICES_KEY: &str = "voiceGeminiCustomVoices";
/// The pre-#3046 Replies voice: read once by the migration, never owned or written.
const REPLIES_VOICE_KEY: &str = "voiceRepliesGeminiVoice";

/// How many custom voices can be stored.
pub const MAX_CUSTOM_VOICES: usize = 20;
const MAX_NAME_CHARS: usize = 40;

/// Whether `key` is the custom-voice setting.
pub(super) fn owns(key: &str) -> bool {
    key == CUSTOM_VOICES_KEY
}

/// What is known about a stored voice ID.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CustomVoiceStatus {
    /// Google confirmed the ID exists for the stored key.
    Checked,
    /// Stored without a key, so Google was never asked.
    NotChecked,
    /// Google answered that the ID does not exist.
    Unavailable,
}

/// One stored custom voice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomVoice {
    pub id: String,
    pub display_name: String,
    pub status: CustomVoiceStatus,
}

/// The trimmed label, or why it is refused: 1 to 40 characters and no control characters.
pub fn validate_display_name(name: &str) -> Result<String, &'static str> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("a voice name cannot be empty");
    }
    if trimmed.chars().count() > MAX_NAME_CHARS {
        return Err("a voice name is at most 40 characters");
    }
    if trimmed.chars().any(char::is_control) {
        return Err("a voice name cannot hold control characters");
    }
    Ok(trimmed.to_owned())
}

impl VoiceGeminiSettings {
    /// Why `id` cannot be added now, or `Ok` when there is room and it is new.
    pub fn check_new_custom_voice(&self, id: &str) -> Result<(), &'static str> {
        if self.custom_voices.iter().any(|voice| voice.id == id) {
            return Err("That voice ID is already stored.");
        }
        if self.custom_voices.len() >= MAX_CUSTOM_VOICES {
            return Err("You can store up to 20 custom voices.");
        }
        Ok(())
    }

    /// Why `id` cannot be the main voice, or `Ok` for a prebuilt name or a stored custom id. The
    /// reason is fixed text so a log line can carry it without the rejected value.
    pub fn check_main_voice(&self, id: &str) -> Result<(), &'static str> {
        if id.starts_with("voicekey_") {
            return Err("a voice key (voicekey_) cannot be a voice");
        }
        if is_custom_id(id) {
            return if self.custom_voices.iter().any(|voice| voice.id == id) {
                Ok(())
            } else {
                Err("that custom voice is not stored")
            };
        }
        if is_prebuilt_name(id) {
            Ok(())
        } else {
            Err("a voice name is 1 to 64 letters, digits, dashes or underscores")
        }
    }
}

/// Unusable entries (bad ID, bad label, repeats, past the cap) are dropped, not repaired.
pub(super) fn parse_custom_voices(object: &Map<String, Value>) -> Vec<CustomVoice> {
    let Some(Value::Array(items)) = object.get(CUSTOM_VOICES_KEY) else {
        return Vec::new();
    };
    let mut voices: Vec<CustomVoice> = Vec::new();
    for item in items {
        let Ok(mut voice) = serde_json::from_value::<CustomVoice>(item.clone()) else {
            continue;
        };
        let Ok(name) = validate_display_name(&voice.display_name) else {
            continue;
        };
        if CustomVoiceId::parse(&voice.id).is_err() || voices.iter().any(|v| v.id == voice.id) {
            continue;
        }
        voice.display_name = name;
        voices.push(voice);
        if voices.len() == MAX_CUSTOM_VOICES {
            break;
        }
    }
    voices
}

/// The one-time move from two voice keys to one (#3046), run on the raw settings before they are
/// read. The main voice becomes the Replies voice, else the old Live voice, else `Orus`, skipping a
/// value that is not a usable choice. The old Live voice becomes the fallback when a fallback may
/// hold it. `voiceLiveFallbackVoice` marks the run done, so a second run only drops a stray
/// Replies key.
pub(super) fn migrate_replies_voice(object: &mut Map<String, Value>) {
    let replies = object.remove(REPLIES_VOICE_KEY);
    if object.contains_key(FALLBACK_KEY) {
        return;
    }
    let probe = VoiceGeminiSettings {
        custom_voices: parse_custom_voices(object),
        ..VoiceGeminiSettings::default()
    };
    let live = object
        .get(VOICE_KEY)
        .and_then(Value::as_str)
        .map(str::to_owned);
    let main = [replies.as_ref().and_then(Value::as_str), live.as_deref()]
        .into_iter()
        .flatten()
        .find(|id| match probe.check_main_voice(id) {
            Ok(()) => true,
            Err(reason) => {
                log::warn!("voice settings: a saved voice was skipped in the migration: {reason}");
                false
            }
        })
        .unwrap_or(DEFAULT_LIVE_VOICE)
        .to_owned();
    let fallback = live
        .as_deref()
        .filter(|id| validate_live_voice(id).is_ok())
        .unwrap_or(DEFAULT_LIVE_VOICE)
        .to_owned();
    object.insert(VOICE_KEY.to_owned(), Value::from(main));
    object.insert(FALLBACK_KEY.to_owned(), Value::from(fallback));
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &VoiceGeminiSettings) {
    map.insert(
        CUSTOM_VOICES_KEY.to_owned(),
        serde_json::json!(settings.custom_voices),
    );
}

pub(super) fn refused(why: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidInput, why.to_owned())
}

impl SettingsStore {
    /// `voice.gemini.addCustomVoice`: the caller has parsed the ID and trimmed the label.
    pub async fn add_custom_voice(&mut self, voice: CustomVoice) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice
            .gemini
            .check_new_custom_voice(&voice.id)
            .map_err(refused)?;
        next.voice.gemini.custom_voices.push(voice);
        self.persist_whole(next).await
    }

    /// `voice.gemini.removeCustomVoice`: absent IDs are fine, and a removed voice that was the
    /// selected voice returns the voice to `Orus`.
    pub async fn remove_custom_voice(&mut self, id: &str) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice
            .gemini
            .custom_voices
            .retain(|voice| voice.id != id);
        if next.voice.gemini.live_voice == id {
            next.voice.gemini.live_voice = DEFAULT_LIVE_VOICE.to_owned();
        }
        self.persist_whole(next).await
    }

    /// `voice.gemini.checkCustomVoices`: every update lands in one write.
    pub async fn set_custom_voice_statuses(
        &mut self,
        updates: &[(String, CustomVoiceStatus)],
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        for voice in &mut next.voice.gemini.custom_voices {
            if let Some((_, status)) = updates.iter().find(|(id, _)| *id == voice.id) {
                voice.status = *status;
            }
        }
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "voice_gemini_voices.test.rs"]
mod tests;
