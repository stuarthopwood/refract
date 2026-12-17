// Chooses which of the account's Gemini models each voice mode may offer.
use serde::{Deserialize, Serialize};

use super::VoiceMode;

/// One model as `models.list` reports it; only the fields the filters read.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawModel {
    pub name: String,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub supported_generation_methods: Vec<String>,
}

/// A model a picker can show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModel {
    pub id: String,
    pub display_name: String,
}

/// The `voice.gemini.listModels` answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModelList {
    pub mode: VoiceMode,
    pub models: Vec<GeminiModel>,
    pub default_model_id: Option<String>,
}

/// The Live model a start uses when none is saved.
pub const LIVE_FLAGSHIP: &str = "gemini-4-live";

/// The Dictation model used when the user has chosen none; also its flagship preference.
pub const DEFAULT_DICTATION_MODEL: &str = "gemini-transcribe-1";

/// The Replies model used when the user has chosen none.
pub const DEFAULT_REPLIES_MODEL: &str = "gemini-3.8-flash-tts";

/// The preferred flagship per mode; a mode with no listed preference takes the first model.
const FLAGSHIPS: [(VoiceMode, &str); 3] = [
    (VoiceMode::Live, LIVE_FLAGSHIP),
    (VoiceMode::Dictation, DEFAULT_DICTATION_MODEL),
    (VoiceMode::Replies, DEFAULT_REPLIES_MODEL),
];

/// Ids that are not general text transcription models.
const NOT_DICTATION: [&str; 6] = ["tts", "embedding", "image", "live", "imagen", "veo"];

const MAX_ID_CHARS: usize = 128;

/// An id is 1 to 128 of letters, digits, `.`, `_` and `-`.
pub fn is_valid_model_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_CHARS
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn supports(model: &RawModel, method: &str) -> bool {
    model
        .supported_generation_methods
        .iter()
        .any(|m| m == method)
}

fn offered(mode: VoiceMode, id: &str, model: &RawModel) -> bool {
    match mode {
        VoiceMode::Live => supports(model, "bidiGenerateContent"),
        VoiceMode::Replies => id.contains("tts") && supports(model, "generateContent"),
        VoiceMode::Dictation => {
            supports(model, "generateContent") && !NOT_DICTATION.iter().any(|bad| id.contains(bad))
        }
    }
}

/// Filters and orders `raw` for `mode`, in API order, dropping unsafe ids.
pub fn models_for_mode(mode: VoiceMode, raw: &[RawModel]) -> GeminiModelList {
    let models: Vec<GeminiModel> = raw
        .iter()
        .filter_map(|model| {
            let id = model.name.strip_prefix("models/").unwrap_or(&model.name);
            if !is_valid_model_id(id) || !offered(mode, id, model) {
                return None;
            }
            Some(GeminiModel {
                id: id.to_owned(),
                display_name: model
                    .display_name
                    .clone()
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or_else(|| id.to_owned()),
            })
        })
        .collect();
    let preferred = FLAGSHIPS
        .iter()
        .find(|(flagship_mode, _)| *flagship_mode == mode)
        .map(|(_, id)| *id);
    let default_model_id = preferred
        .filter(|id| models.iter().any(|model| model.id == *id))
        .map(str::to_owned)
        .or_else(|| models.first().map(|model| model.id.clone()));
    GeminiModelList {
        mode,
        models,
        default_model_id,
    }
}

#[cfg(test)]
#[path = "models.test.rs"]
mod tests;
