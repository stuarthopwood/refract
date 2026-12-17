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
    #[serde(default, deserialize_with = "methods_without_nulls")]
    pub supported_generation_methods: Vec<String>,
}

/// The API reports `[null]` for some unreleased models; one such entry must not fail the whole list.
fn methods_without_nulls<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<String>, D::Error> {
    let methods = Vec::<Option<String>>::deserialize(deserializer)?;
    Ok(methods.into_iter().flatten().collect())
}

/// A model a picker can show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModel {
    pub id: String,
    pub display_name: String,
    /// Set on the one newest model of a mode that marks its newest; omitted when false.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub latest: bool,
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

/// Live ids Google's deprecation table lists with a replacement; the API still reports them.
const LEGACY_LIVE_MODELS: [&str; 6] = [
    "gemini-3.8-live",
    "gemini-3.8-live-extended-thinking",
    "gemini-3.1-flash-live-preview",
    "gemini-2.5-flash-native-audio-latest",
    "gemini-2.5-flash-native-audio-preview-09-2025",
    "gemini-2.5-flash-native-audio-preview-12-2025",
];

/// Live ids that translate, return text only or serve robots, so hold no spoken conversation.
const NOT_CONVERSATION: [&str; 3] = ["translate", "transcribe", "robotics"];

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
        VoiceMode::Live => {
            supports(model, "bidiGenerateContent")
                && !NOT_CONVERSATION.iter().any(|word| id.contains(word))
                && !LEGACY_LIVE_MODELS.contains(&id)
        }
        VoiceMode::Replies => id.contains("tts") && supports(model, "generateContent"),
        VoiceMode::Dictation => id.contains("transcribe") && supports(model, "generateContent"),
    }
}

/// Orders ids by release. An id ending in its own `-N` version (`gemini-transcribe-1`) outranks
/// ones that carry a Gemini generation instead (`gemini-3.5-transcribe`): Google renamed the
/// family that way when it superseded the generation-named models.
fn version_key(id: &str) -> (bool, Vec<u64>) {
    let family_versioned = id
        .rsplit('-')
        .next()
        .is_some_and(|last| !last.is_empty() && last.bytes().all(|b| b.is_ascii_digit()));
    let runs = id
        .split(|c: char| !c.is_ascii_digit())
        .filter(|run| !run.is_empty())
        .map(|run| run.parse().unwrap_or(u64::MAX))
        .collect();
    (family_versioned, runs)
}

/// Marks the newest model; on a tie the one listed first wins.
fn mark_latest(models: &mut [GeminiModel]) {
    let mut newest: Option<(usize, (bool, Vec<u64>))> = None;
    for (index, model) in models.iter().enumerate() {
        let key = version_key(&model.id);
        if newest.as_ref().is_none_or(|(_, best)| key > *best) {
            newest = Some((index, key));
        }
    }
    if let Some((index, _)) = newest {
        models[index].latest = true;
    }
}

/// Filters and orders `raw` for `mode`, in API order, dropping unsafe ids.
pub fn models_for_mode(mode: VoiceMode, raw: &[RawModel]) -> GeminiModelList {
    let mut models: Vec<GeminiModel> = raw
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
                latest: false,
            })
        })
        .collect();
    if mode == VoiceMode::Dictation {
        mark_latest(&mut models);
    }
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
