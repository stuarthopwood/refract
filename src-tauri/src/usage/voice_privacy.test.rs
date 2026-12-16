// The privacy allow-list: only these columns exist, and nothing sent to the renderer goes beyond them.
use super::tests::{insert, open, Seed, DAY, T0};
use super::*;

const ALLOWED_COLUMNS: [&str; 12] = [
    "id",
    "started_at_ms",
    "mode",
    "provider",
    "model",
    "audio_seconds",
    "input_audio_tokens",
    "output_audio_tokens",
    "input_text_tokens",
    "output_text_tokens",
    "est_cost_usd",
    "price_date",
];

const FORBIDDEN_WORDS: [&str; 8] = [
    "audio_data",
    "audiodata",
    "transcript",
    "voiceid",
    "voice_id",
    "apikey",
    "api_key",
    "prompt",
];

#[test]
fn the_table_holds_only_the_allow_listed_columns() {
    let conn = open();
    let mut stmt = conn.prepare("PRAGMA table_info(voice_usage)").unwrap();
    let mut columns: Vec<String> = stmt
        .query_map([], |r| r.get(1))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    columns.sort();
    let mut expected: Vec<String> = ALLOWED_COLUMNS.iter().map(|c| (*c).to_string()).collect();
    expected.push("end_reason".into());
    expected.sort();
    assert_eq!(columns, expected);
}

fn keys(value: &serde_json::Value, out: &mut Vec<String>) {
    match value {
        serde_json::Value::Object(map) => {
            for (k, v) in map {
                out.push(k.to_lowercase());
                keys(v, out);
            }
        }
        serde_json::Value::Array(items) => items.iter().for_each(|v| keys(v, out)),
        _ => {}
    }
}

#[test]
fn the_responses_carry_no_audio_transcript_voice_or_key_field() {
    let conn = open();
    insert(
        &conn,
        Seed {
            audio_in: 10,
            cost: Some(0.1),
            ..Seed::default()
        },
    );
    let filters = Filters {
        range: "custom".into(),
        from: Some(T0),
        to: Some(T0 + DAY),
        ..Filters::default()
    };
    let ctx = QueryCtx {
        now_ms: T0,
        tz_offset_minutes: 0,
    };
    let summary = serde_json::to_value(voice_summary(&conn, &filters, &ctx).unwrap()).unwrap();
    let days = serde_json::to_value(voice_by_day(&conn, &filters, &ctx).unwrap()).unwrap();
    let mut seen = Vec::new();
    keys(&summary, &mut seen);
    keys(&days, &mut seen);
    assert!(
        seen.iter().any(|k| k == "audiotokens"),
        "keys were not collected"
    );
    for key in &seen {
        for word in FORBIDDEN_WORDS {
            assert!(!key.contains(word), "response key {key} looks like {word}");
        }
    }
}
