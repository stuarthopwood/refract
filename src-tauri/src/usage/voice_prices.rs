// Gemini voice price table and cost estimate. Prices are an estimate; the bill is Google's.

use super::voice_recorder::VoiceCounts;

/// USD per 1M tokens for one model from `effective_from` (inclusive, `YYYY-MM-DD`) until the next row.
pub struct PriceRow {
    pub model: &'static str,
    pub effective_from: &'static str,
    pub input_text: f64,
    pub input_audio: f64,
    pub output_text: f64,
    pub output_audio: f64,
}

// Source: https://aistudio.google.com/docs/pricing, paid tier, first price block per model.
// The page states the TTS promotional rate through 2026-12-31 and a higher rate from 2027-01-01.
// A zero rate means the page lists no price for that modality on that model.
// Rows are grouped per model and ascending by `effective_from`.
const FLOOR: &str = "2026-01-01";

const PRICES: [PriceRow; 6] = [
    PriceRow {
        model: "gemini-4-live",
        effective_from: FLOOR,
        input_text: 0.75,
        input_audio: 3.00,
        output_text: 4.50,
        output_audio: 12.00,
    },
    PriceRow {
        model: "gemini-transcribe-1",
        effective_from: FLOOR,
        input_text: 0.0,
        input_audio: 1.25,
        output_text: 7.50,
        output_audio: 0.0,
    },
    PriceRow {
        model: "gemini-3.8-flash-tts",
        effective_from: FLOOR,
        input_text: 0.50,
        input_audio: 0.0,
        output_text: 0.0,
        output_audio: 9.00,
    },
    PriceRow {
        model: "gemini-3.8-flash-tts",
        effective_from: "2027-01-01",
        input_text: 1.00,
        input_audio: 0.0,
        output_text: 0.0,
        output_audio: 18.00,
    },
    PriceRow {
        model: "gemini-3.8-flash-lite-tts",
        effective_from: FLOOR,
        input_text: 0.50,
        input_audio: 0.0,
        output_text: 0.0,
        output_audio: 6.00,
    },
    PriceRow {
        model: "gemini-3.8-flash-lite-tts",
        effective_from: "2027-01-01",
        input_text: 1.00,
        input_audio: 0.0,
        output_text: 0.0,
        output_audio: 12.00,
    },
];

/// Estimated USD cost and the `effective_from` of the row used, for the row in force on `date`
/// (`YYYY-MM-DD`). `None` for a model with no row or a date before its first row.
pub fn estimate_cost(model: &str, date: &str, counts: VoiceCounts) -> Option<(f64, &'static str)> {
    // Fixed-width ISO dates sort lexically, so a string compare is a date compare.
    let row = PRICES
        .iter()
        .rfind(|r| r.model == model && r.effective_from <= date)?;
    let per_million = counts.input_text as f64 * row.input_text
        + counts.input_audio as f64 * row.input_audio
        + counts.output_text as f64 * row.output_text
        + counts.output_audio as f64 * row.output_audio;
    Some((per_million / 1_000_000.0, row.effective_from))
}

#[cfg(test)]
#[path = "voice_prices.test.rs"]
mod tests;
