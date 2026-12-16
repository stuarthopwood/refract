// Turns a Gemini `usageMetadata` object (Live or generateContent) into per-modality token counts.

use serde_json::Value;

use super::voice_recorder::VoiceCounts;

/// Sums the `tokenCount` of every entry in `details` (a `ModalityTokenCount` array) for `modality`.
fn modality_tokens(details: Option<&Value>, modality: &str) -> u64 {
    details
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| entry.get("modality").and_then(Value::as_str) == Some(modality))
        .filter_map(|entry| entry.get("tokenCount").and_then(Value::as_u64))
        .fold(0, u64::saturating_add)
}

/// Parses a Gemini `usageMetadata` object into typed counts. Missing details give zeros.
pub fn parse_usage_metadata(value: &Value) -> VoiceCounts {
    let prompt = value.get("promptTokensDetails");
    // Live names the output array `responseTokensDetails`, generateContent `candidatesTokensDetails`.
    let output_details = |modality| {
        modality_tokens(value.get("responseTokensDetails"), modality).saturating_add(
            modality_tokens(value.get("candidatesTokensDetails"), modality),
        )
    };
    // Thinking tokens bill at the output text rate.
    let thoughts = value
        .get("thoughtsTokenCount")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    VoiceCounts {
        input_audio: modality_tokens(prompt, "AUDIO"),
        output_audio: output_details("AUDIO"),
        input_text: modality_tokens(prompt, "TEXT"),
        output_text: output_details("TEXT").saturating_add(thoughts),
    }
}

#[cfg(test)]
#[path = "voice_metadata.test.rs"]
mod tests;
