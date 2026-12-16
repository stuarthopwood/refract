use super::*;
use serde_json::json;

fn tuple(c: &VoiceCounts) -> (u64, u64, u64, u64) {
    (c.input_audio, c.output_audio, c.input_text, c.output_text)
}

#[test]
fn live_metadata_maps_each_modality() {
    let metadata = json!({
        "promptTokenCount": 32000,
        "responseTokenCount": 13500,
        "thoughtsTokenCount": 300,
        "totalTokenCount": 45800,
        "promptTokensDetails": [
            {"modality": "AUDIO", "tokenCount": 30000},
            {"modality": "TEXT", "tokenCount": 2000}
        ],
        "responseTokensDetails": [
            {"modality": "AUDIO", "tokenCount": 12000},
            {"modality": "TEXT", "tokenCount": 1000}
        ]
    });
    // Thought tokens join the output text count.
    assert_eq!(
        tuple(&parse_usage_metadata(&metadata)),
        (30000, 12000, 2000, 1300)
    );
}

#[test]
fn generate_content_metadata_reads_candidates_details() {
    let metadata = json!({
        "promptTokenCount": 1500,
        "candidatesTokenCount": 200,
        "totalTokenCount": 1700,
        "promptTokensDetails": [{"modality": "AUDIO", "tokenCount": 1500}],
        "candidatesTokensDetails": [{"modality": "TEXT", "tokenCount": 200}]
    });
    assert_eq!(tuple(&parse_usage_metadata(&metadata)), (1500, 0, 0, 200));
}

#[test]
fn tts_metadata_counts_output_audio() {
    let metadata = json!({
        "promptTokensDetails": [{"modality": "TEXT", "tokenCount": 200}],
        "candidatesTokensDetails": [{"modality": "AUDIO", "tokenCount": 10000}]
    });
    assert_eq!(tuple(&parse_usage_metadata(&metadata)), (0, 10000, 200, 0));
}

#[test]
fn missing_details_give_zeros() {
    assert_eq!(tuple(&parse_usage_metadata(&json!({}))), (0, 0, 0, 0));
    let totals_only = json!({"promptTokenCount": 10, "totalTokenCount": 10});
    assert_eq!(tuple(&parse_usage_metadata(&totals_only)), (0, 0, 0, 0));
}

#[test]
fn thoughts_count_without_details_still_lands_in_output_text() {
    assert_eq!(
        tuple(&parse_usage_metadata(&json!({"thoughtsTokenCount": 40}))),
        (0, 0, 0, 40)
    );
}

#[test]
fn repeated_modality_entries_add_and_other_modalities_are_ignored() {
    let metadata = json!({
        "promptTokensDetails": [
            {"modality": "AUDIO", "tokenCount": 10},
            {"modality": "AUDIO", "tokenCount": 5},
            {"modality": "IMAGE", "tokenCount": 99},
            {"modality": "TEXT"}
        ]
    });
    assert_eq!(tuple(&parse_usage_metadata(&metadata)), (15, 0, 0, 0));
}

#[test]
fn non_object_input_gives_zeros() {
    assert_eq!(tuple(&parse_usage_metadata(&json!(null))), (0, 0, 0, 0));
    assert_eq!(tuple(&parse_usage_metadata(&json!("oops"))), (0, 0, 0, 0));
}
