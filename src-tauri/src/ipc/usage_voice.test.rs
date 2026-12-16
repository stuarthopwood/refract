// The handlers' argument handling; the queries themselves are tested beside `voice_queries`.
use super::*;
use crate::usage::schema;
use serde_json::json;

const T0: i64 = 1_797_379_200_000;
const HOUR: i64 = 3_600_000;

fn seeded() -> rusqlite::Connection {
    let dir = crate::test_scratch::path("usage-voice");
    std::fs::create_dir_all(&dir).unwrap();
    let conn = schema::open_db(&dir.join("usage.db")).unwrap();
    for (at, mode) in [(T0, "live"), (T0 + HOUR, "dictation")] {
        conn.execute(
            "INSERT INTO voice_usage (started_at_ms, mode, provider, model, audio_seconds, \
             est_cost_usd, end_reason) VALUES (?1, ?2, 'gemini', 'gemini-4-live', 30, 0.5, 'normal')",
            rusqlite::params![at, mode],
        )
        .unwrap();
    }
    conn
}

fn run(conn: &rusqlite::Connection, args: &[Value]) -> (Value, Value) {
    let (filters, mut ctx) = parse_args(args).unwrap();
    ctx.now_ms = T0 + 2 * HOUR;
    let summary = to_json(&voice_queries::voice_summary(conn, &filters, &ctx).unwrap()).unwrap();
    let by_day = to_json(&voice_queries::voice_by_day(conn, &filters, &ctx).unwrap()).unwrap();
    (summary, by_day)
}

#[test]
fn only_range_from_and_to_survive_the_filters() {
    let all = json!({
        "range": "custom", "from": 5, "to": 9,
        "project": "p", "model": "m", "reasoning": "high", "agentType": "main",
        "sessionDir": "C:/work", "sessionFile": "C:/work/a.jsonl"
    });
    let (filters, _) = parse_args(&[all]).unwrap();
    assert_eq!(filters.range, "custom");
    assert_eq!((filters.from, filters.to), (Some(5), Some(9)));
    assert!(filters.project.is_none() && filters.model.is_none() && filters.reasoning.is_none());
    assert!(filters.agent_type.is_none());
    assert!(filters.session_dir.is_none() && filters.session_file.is_none());
}

#[test]
fn other_filters_leave_the_voice_results_unchanged() {
    let conn = seeded();
    let plain = json!({ "range": "custom", "from": T0, "to": T0 + 3 * HOUR });
    let busy = json!({
        "range": "custom", "from": T0, "to": T0 + 3 * HOUR,
        "project": "nothing-matches", "model": "nothing", "reasoning": "none",
        "agentType": "advisor", "sessionDir": "C:/nowhere", "sessionFile": "C:/nowhere/a.jsonl"
    });
    let (plain_summary, plain_days) = run(&conn, &[plain]);
    let (busy_summary, busy_days) = run(&conn, &[busy]);
    assert_eq!(plain_summary["hasAny"], true);
    assert_eq!(plain_summary, busy_summary);
    assert_eq!(plain_days, busy_days);
}

#[test]
fn the_summary_and_day_rows_have_the_contract_shape() {
    let conn = seeded();
    let (summary, days) = run(
        &conn,
        &[json!({ "range": "custom", "from": T0, "to": T0 + 3 * HOUR })],
    );
    let live = &summary["modes"]["live"];
    for key in [
        "geminiMinutes",
        "localMinutes",
        "audioTokens",
        "estCostUsd",
        "unknownCostCount",
        "rows",
    ] {
        assert!(live.get(key).is_some(), "missing {key}");
    }
    assert_eq!(live["rows"], 1);
    assert!(summary["modes"]["replies"]["estCostUsd"].is_null());
    assert!(summary["pricingSource"]
        .as_str()
        .unwrap()
        .starts_with("https://"));
    let first = &days[0];
    assert_eq!(first["day"], "2026-12-16");
    assert_eq!(first["mode"], "live");
    assert_eq!(first["provider"], "gemini");
    assert_eq!(first["minutes"], 0.5);
}

#[test]
fn the_time_zone_argument_moves_the_day() {
    let conn = seeded();
    let range = json!({ "range": "custom", "from": T0 - 1000, "to": T0 + 3 * HOUR });
    // The renderer sends minutes WEST of UTC: 300 is UTC-05:00, so 00:00Z is the day before.
    let (_, days) = run(&conn, &[range, json!(300)]);
    assert_eq!(days[0]["day"], "2026-12-15");
}

#[test]
fn a_missing_or_bad_argument_is_an_invalid_argument() {
    assert_eq!(parse_args(&[]).unwrap_err().code, "invalid-argument");
    let unknown = parse_args(&[json!({ "range": "forever" })]);
    assert_eq!(unknown.unwrap_err().code, "invalid-argument");
    let bad_tz = parse_args(&[json!({ "range": "7d" }), json!("west")]);
    assert_eq!(bad_tz.unwrap_err().code, "invalid-argument");
}
