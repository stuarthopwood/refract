// Gemini voice settings: a provider and model per mode, the Live thinking level and the voice
// persona. Flattened into `VoiceSettings`; the API key is never a setting.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::voice::gemini::models::is_valid_model_id;
use crate::voice::gemini::{ThinkingLevel, VoiceMode, VoiceProvider};

use super::super::{Settings, SettingsStore};
use super::voice_gemini_voices as voices;
use super::voice_gemini_voices::CustomVoice;

const LIVE_PROVIDER_KEY: &str = "voiceLiveProvider";
const DICTATION_PROVIDER_KEY: &str = "voiceDictationProvider";
const REPLIES_PROVIDER_KEY: &str = "voiceRepliesProvider";
const LIVE_MODEL_KEY: &str = "voiceLiveModel";
const DICTATION_MODEL_KEY: &str = "voiceDictationModel";
const REPLIES_MODEL_KEY: &str = "voiceRepliesModel";
const THINKING_KEY: &str = "voiceLiveThinkingLevel";
const PERSONA_KEY: &str = "voicePersona";

/// Whether `key` is one of the eight Gemini voice settings.
pub(super) fn owns(key: &str) -> bool {
    [
        LIVE_PROVIDER_KEY,
        DICTATION_PROVIDER_KEY,
        REPLIES_PROVIDER_KEY,
        LIVE_MODEL_KEY,
        DICTATION_MODEL_KEY,
        REPLIES_MODEL_KEY,
        THINKING_KEY,
        PERSONA_KEY,
    ]
    .contains(&key)
        || voices::owns(key)
}

/// The longest persona, in characters.
pub const MAX_PERSONA_CHARS: usize = 4000;

/// Unset providers and models are absent from the file, not null.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct VoiceGeminiSettings {
    #[serde(rename = "voiceLiveProvider", skip_serializing_if = "Option::is_none")]
    pub live_provider: Option<VoiceProvider>,
    #[serde(
        rename = "voiceDictationProvider",
        skip_serializing_if = "Option::is_none"
    )]
    pub dictation_provider: Option<VoiceProvider>,
    #[serde(
        rename = "voiceRepliesProvider",
        skip_serializing_if = "Option::is_none"
    )]
    pub replies_provider: Option<VoiceProvider>,
    #[serde(rename = "voiceLiveModel", skip_serializing_if = "Option::is_none")]
    pub live_model: Option<String>,
    #[serde(
        rename = "voiceDictationModel",
        skip_serializing_if = "Option::is_none"
    )]
    pub dictation_model: Option<String>,
    #[serde(rename = "voiceRepliesModel", skip_serializing_if = "Option::is_none")]
    pub replies_model: Option<String>,
    #[serde(rename = "voiceLiveThinkingLevel")]
    pub live_thinking_level: ThinkingLevel,
    #[serde(rename = "voicePersona")]
    pub persona: String,
    /// Custom voice IDs the user stored; they are never secrets.
    #[serde(rename = "voiceGeminiCustomVoices")]
    pub custom_voices: Vec<CustomVoice>,
    /// The Replies voice: a prebuilt name or a stored custom ID; `None` is the default voice.
    #[serde(
        rename = "voiceRepliesGeminiVoice",
        skip_serializing_if = "Option::is_none"
    )]
    pub replies_voice: Option<String>,
}

impl VoiceGeminiSettings {
    /// The saved provider for `mode`, `None` when unset.
    pub fn provider(&self, mode: VoiceMode) -> Option<VoiceProvider> {
        match mode {
            VoiceMode::Live => self.live_provider,
            VoiceMode::Dictation => self.dictation_provider,
            VoiceMode::Replies => self.replies_provider,
        }
    }

    fn provider_mut(&mut self, mode: VoiceMode) -> &mut Option<VoiceProvider> {
        match mode {
            VoiceMode::Live => &mut self.live_provider,
            VoiceMode::Dictation => &mut self.dictation_provider,
            VoiceMode::Replies => &mut self.replies_provider,
        }
    }

    fn model_mut(&mut self, mode: VoiceMode) -> &mut Option<String> {
        match mode {
            VoiceMode::Live => &mut self.live_model,
            VoiceMode::Dictation => &mut self.dictation_model,
            VoiceMode::Replies => &mut self.replies_model,
        }
    }
}

/// A model id is 1 to 128 of `A-Za-z0-9._-` with no `models/` prefix.
pub fn validate_model(id: &str) -> Result<(), &'static str> {
    if is_valid_model_id(id) {
        Ok(())
    } else {
        Err("a model id is 1 to 128 letters, digits, dots, dashes or underscores")
    }
}

/// The trimmed persona, or why it is refused: at most 4000 characters and no NUL.
pub fn validate_persona(persona: &str) -> Result<String, &'static str> {
    let trimmed = persona.trim();
    if trimmed.contains('\0') {
        return Err("the persona contains a NUL character");
    }
    if trimmed.chars().count() > MAX_PERSONA_CHARS {
        return Err("the persona is longer than 4000 characters");
    }
    Ok(trimmed.to_owned())
}

fn read_provider(object: &Map<String, Value>, key: &str) -> Option<VoiceProvider> {
    object
        .get(key)
        .and_then(|value| serde_json::from_value(value.clone()).ok())
}

fn read_model(object: &Map<String, Value>, key: &str) -> Option<String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .filter(|id| validate_model(id).is_ok())
        .map(str::to_owned)
}

/// A missing, wrong-typed or no-longer-valid value reads as its default.
pub(super) fn parse(object: &Map<String, Value>) -> VoiceGeminiSettings {
    let custom_voices = voices::parse_custom_voices(object);
    let replies_voice = voices::parse_replies_voice(object, &custom_voices);
    VoiceGeminiSettings {
        live_provider: read_provider(object, LIVE_PROVIDER_KEY),
        dictation_provider: read_provider(object, DICTATION_PROVIDER_KEY),
        replies_provider: read_provider(object, REPLIES_PROVIDER_KEY),
        live_model: read_model(object, LIVE_MODEL_KEY),
        dictation_model: read_model(object, DICTATION_MODEL_KEY),
        replies_model: read_model(object, REPLIES_MODEL_KEY),
        live_thinking_level: object
            .get(THINKING_KEY)
            .and_then(|value| serde_json::from_value(value.clone()).ok())
            .unwrap_or_default(),
        persona: object
            .get(PERSONA_KEY)
            .and_then(Value::as_str)
            .and_then(|text| validate_persona(text).ok())
            .unwrap_or_default(),
        custom_voices,
        replies_voice,
    }
}

fn put<T: Serialize>(map: &mut Map<String, Value>, key: &str, value: &Option<T>) {
    match value {
        Some(inner) => {
            map.insert(key.to_owned(), serde_json::json!(inner));
        }
        None => {
            map.remove(key);
        }
    }
}

pub(super) fn write(map: &mut Map<String, Value>, settings: &VoiceGeminiSettings) {
    put(map, LIVE_PROVIDER_KEY, &settings.live_provider);
    put(map, DICTATION_PROVIDER_KEY, &settings.dictation_provider);
    put(map, REPLIES_PROVIDER_KEY, &settings.replies_provider);
    put(map, LIVE_MODEL_KEY, &settings.live_model);
    put(map, DICTATION_MODEL_KEY, &settings.dictation_model);
    put(map, REPLIES_MODEL_KEY, &settings.replies_model);
    map.insert(
        THINKING_KEY.to_owned(),
        serde_json::json!(settings.live_thinking_level),
    );
    map.insert(
        PERSONA_KEY.to_owned(),
        Value::from(settings.persona.as_str()),
    );
    voices::write(map, settings);
}

impl SettingsStore {
    /// `settings.setVoiceProvider`: the caller has checked a key exists for `gemini`.
    pub async fn set_voice_provider(
        &mut self,
        mode: VoiceMode,
        provider: Option<VoiceProvider>,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        *next.voice.gemini.provider_mut(mode) = provider;
        self.persist_whole(next).await
    }

    /// `settings.setVoiceModel`: `None` returns the mode to the flagship.
    pub async fn set_voice_model(
        &mut self,
        mode: VoiceMode,
        model: Option<String>,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        *next.voice.gemini.model_mut(mode) = model;
        self.persist_whole(next).await
    }

    /// `settings.setVoiceThinkingLevel`.
    pub async fn set_voice_thinking_level(
        &mut self,
        level: ThinkingLevel,
    ) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.gemini.live_thinking_level = level;
        self.persist_whole(next).await
    }

    /// `settings.setVoicePersona`: the caller has validated and trimmed the text.
    pub async fn set_voice_persona(&mut self, persona: String) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.voice.gemini.persona = persona;
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "voice_gemini.test.rs"]
mod tests;
