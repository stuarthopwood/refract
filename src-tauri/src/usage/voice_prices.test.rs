use super::*;

fn counts(input_audio: u64, output_audio: u64, input_text: u64, output_text: u64) -> VoiceCounts {
    VoiceCounts {
        input_audio,
        output_audio,
        input_text,
        output_text,
    }
}

fn cost(model: &str, date: &str, c: VoiceCounts) -> f64 {
    estimate_cost(model, date, c).expect("price row").0
}

#[test]
fn live_session_matches_the_worked_example() {
    let c = counts(30_000, 12_000, 2_000, 1_000);
    assert!((cost("gemini-4-live", "2026-12-20", c) - 0.24).abs() < 1e-9);
}

#[test]
fn dictation_matches_the_worked_example() {
    let c = counts(1_500, 0, 0, 200);
    assert!((cost("gemini-transcribe-1", "2026-12-20", c) - 0.003375).abs() < 1e-9);
}

#[test]
fn replies_price_changes_on_the_new_year() {
    let c = counts(0, 10_000, 200, 0);
    let (before, before_date) = estimate_cost("gemini-3.8-flash-tts", "2026-12-20", c).unwrap();
    assert!((before - 0.0901).abs() < 1e-9);
    assert_eq!(before_date, "2026-01-01");
    let (after, after_date) = estimate_cost("gemini-3.8-flash-tts", "2027-01-02", c).unwrap();
    assert!((after - 0.1802).abs() < 1e-9);
    assert_eq!(after_date, "2027-01-01");
}

#[test]
fn boundary_day_belongs_to_the_row_that_starts_on_it() {
    let c = counts(0, 10_000, 200, 0);
    let last_old = cost("gemini-3.8-flash-tts", "2026-12-31", c);
    let first_new = cost("gemini-3.8-flash-tts", "2027-01-01", c);
    assert!((last_old - 0.0901).abs() < 1e-9);
    assert!((first_new - 0.1802).abs() < 1e-9);
}

#[test]
fn lite_tts_rows_apply_their_own_rates() {
    let c = counts(0, 10_000, 200, 0);
    assert!((cost("gemini-3.8-flash-lite-tts", "2026-12-31", c) - 0.0601).abs() < 1e-9);
    assert!((cost("gemini-3.8-flash-lite-tts", "2027-01-01", c) - 0.1202).abs() < 1e-9);
}

#[test]
fn unknown_model_has_no_price() {
    let c = counts(1, 1, 1, 1);
    assert!(estimate_cost("gemini-x-unlisted", "2026-12-20", c).is_none());
}

#[test]
fn date_before_the_first_row_has_no_price() {
    let c = counts(1, 1, 1, 1);
    assert!(estimate_cost("gemini-4-live", "2025-12-31", c).is_none());
}

#[test]
fn zero_counts_cost_zero_not_unknown() {
    let (value, _) = estimate_cost("gemini-4-live", "2026-12-20", counts(0, 0, 0, 0)).unwrap();
    assert_eq!(value, 0.0);
}
