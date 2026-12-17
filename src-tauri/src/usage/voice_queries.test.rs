// Voice totals read straight from seeded `voice_usage` rows in a scratch `usage.db`.
use super::*;
use crate::usage::schema;

pub(super) const DAY: i64 = 86_400_000;
const HOUR: i64 = 3_600_000;
/// 2026-12-16T00:00:00Z.
pub(super) const T0: i64 = 1_797_379_200_000;

pub(super) fn open() -> Connection {
    let dir = crate::test_scratch::path("voice-queries");
    std::fs::create_dir_all(&dir).unwrap();
    schema::open_db(&dir.join("usage.db")).unwrap()
}

pub(super) struct Seed<'a> {
    pub at: i64,
    pub mode: &'a str,
    pub provider: &'a str,
    pub model: &'a str,
    pub seconds: f64,
    pub audio_in: i64,
    pub audio_out: i64,
    pub cost: Option<f64>,
}

impl Default for Seed<'_> {
    fn default() -> Self {
        Seed {
            at: T0,
            mode: "live",
            provider: "gemini",
            model: "gemini-4-live",
            seconds: 60.0,
            audio_in: 0,
            audio_out: 0,
            cost: Some(0.0),
        }
    }
}

pub(super) fn insert(conn: &Connection, s: Seed) {
    conn.execute(
        "INSERT INTO voice_usage (started_at_ms, mode, provider, model, audio_seconds, \
         input_audio_tokens, output_audio_tokens, est_cost_usd, end_reason) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'normal')",
        rusqlite::params![
            s.at,
            s.mode,
            s.provider,
            s.model,
            s.seconds,
            s.audio_in,
            s.audio_out,
            s.cost
        ],
    )
    .unwrap();
}

fn custom(from: i64, to: i64) -> Filters {
    Filters {
        range: "custom".into(),
        from: Some(from),
        to: Some(to),
        ..Filters::default()
    }
}

fn ctx(tz_minutes: i64) -> QueryCtx {
    QueryCtx {
        now_ms: T0 + 12 * HOUR,
        tz_offset_minutes: tz_minutes,
    }
}

fn close(a: Option<f64>, b: f64) -> bool {
    a.is_some_and(|a| (a - b).abs() < 1e-9)
}

#[test]
fn summary_totals_each_mode_with_gemini_and_local_minutes_apart() {
    let conn = open();
    insert(
        &conn,
        Seed {
            seconds: 120.0,
            audio_in: 1000,
            audio_out: 500,
            cost: Some(0.10),
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0 + HOUR,
            seconds: 60.0,
            audio_in: 200,
            cost: Some(0.05),
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            mode: "dictation",
            provider: "local",
            model: "local",
            seconds: 90.0,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            mode: "replies",
            provider: "gemini",
            model: "gemini-4-tts",
            seconds: 30.0,
            audio_out: 750,
            cost: Some(0.02),
            ..Seed::default()
        },
    );
    let s = voice_summary(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert!(s.has_any);
    assert_eq!(s.pricing_source, PRICING_SOURCE);
    let live = &s.modes.live;
    assert_eq!(live.rows, 2);
    assert_eq!(live.gemini_minutes, 3.0);
    assert_eq!(live.local_minutes, 0.0);
    assert_eq!(live.audio_tokens, 1700);
    assert!(close(live.est_cost_usd, 0.15));
    assert_eq!(live.unknown_cost_count, 0);
    let dictation = &s.modes.dictation;
    assert_eq!(dictation.local_minutes, 1.5);
    assert_eq!(dictation.gemini_minutes, 0.0);
    assert!(close(dictation.est_cost_usd, 0.0), "local rows cost zero");
    let replies = &s.modes.replies;
    assert_eq!(replies.gemini_minutes, 0.5);
    assert_eq!(replies.audio_tokens, 750);
}

#[test]
fn summary_excludes_rows_outside_the_range() {
    let conn = open();
    insert(
        &conn,
        Seed {
            at: T0 - 1,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0 + DAY,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0 + DAY + 1,
            ..Seed::default()
        },
    );
    let s = voice_summary(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert_eq!(s.modes.live.rows, 2, "both ends of the range are inclusive");
}

#[test]
fn summary_with_no_rows_in_range_has_nothing() {
    let conn = open();
    insert(
        &conn,
        Seed {
            at: T0 - DAY,
            ..Seed::default()
        },
    );
    let s = voice_summary(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert!(!s.has_any);
    assert_eq!(s.modes, VoiceModes::default());
    assert_eq!(s.modes.live.est_cost_usd, None);
}

#[test]
fn a_named_range_runs_from_the_context_clock() {
    let conn = open();
    insert(
        &conn,
        Seed {
            at: T0 - 6 * DAY,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0 - 8 * DAY,
            ..Seed::default()
        },
    );
    let week = Filters {
        range: "7d".into(),
        ..Filters::default()
    };
    assert_eq!(
        voice_summary(&conn, &week, &ctx(0))
            .unwrap()
            .modes
            .live
            .rows,
        1
    );
    let all = Filters {
        range: "all".into(),
        ..Filters::default()
    };
    assert_eq!(
        voice_summary(&conn, &all, &ctx(0)).unwrap().modes.live.rows,
        2
    );
}

#[test]
fn a_bad_range_is_an_invalid_argument() {
    let conn = open();
    let unknown = Filters {
        range: "forever".into(),
        ..Filters::default()
    };
    assert!(matches!(
        voice_summary(&conn, &unknown, &ctx(0)),
        Err(super::super::queries::QueryError::InvalidArgument(_))
    ));
    assert!(voice_by_day(&conn, &custom(T0 + 1, T0), &ctx(0)).is_err());
}

#[test]
fn voice_follows_only_the_date_range_and_ignores_the_other_filters() {
    let conn = open();
    insert(&conn, Seed::default());
    insert(
        &conn,
        Seed {
            model: "gemini-4-tts",
            mode: "replies",
            ..Seed::default()
        },
    );
    let narrowed = Filters {
        project: Some("some-project".into()),
        model: Some("no-such-model".into()),
        reasoning: Some("high".into()),
        ..custom(T0, T0 + DAY)
    };
    let s = voice_summary(&conn, &narrowed, &ctx(0)).unwrap();
    assert_eq!((s.modes.live.rows, s.modes.replies.rows), (1, 1));
    assert_eq!(voice_by_day(&conn, &narrowed, &ctx(0)).unwrap().len(), 2);
}

#[test]
fn a_model_without_a_price_has_an_unknown_cost_never_zero() {
    let conn = open();
    insert(
        &conn,
        Seed {
            model: "gemini-mystery",
            cost: None,
            ..Seed::default()
        },
    );
    let s = voice_summary(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert_eq!(s.modes.live.est_cost_usd, None);
    assert_eq!(s.modes.live.unknown_cost_count, 1);
    assert_eq!(s.modes.live.rows, 1);
    let day = voice_by_day(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert_eq!(day[0].est_cost_usd, None);
}

#[test]
fn a_mixed_total_sums_the_known_rows_and_counts_the_unknown() {
    let conn = open();
    insert(
        &conn,
        Seed {
            cost: Some(0.04),
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            cost: Some(0.01),
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            model: "gemini-mystery",
            cost: None,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            model: "gemini-mystery",
            cost: None,
            ..Seed::default()
        },
    );
    let live = voice_summary(&conn, &custom(T0, T0 + DAY), &ctx(0))
        .unwrap()
        .modes
        .live;
    assert!(close(live.est_cost_usd, 0.05));
    assert_eq!(live.unknown_cost_count, 2);
    assert_eq!(live.rows, 4);
}

#[test]
fn a_group_with_any_unknown_row_reports_an_unknown_cost() {
    let conn = open();
    insert(
        &conn,
        Seed {
            cost: Some(0.04),
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0 + HOUR,
            cost: None,
            ..Seed::default()
        },
    );
    let rows = voice_by_day(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].est_cost_usd, None);
    assert_eq!(rows[0].minutes, 2.0);
}

#[test]
fn days_are_newest_first_then_live_dictation_replies() {
    let conn = open();
    for (at, mode) in [
        (T0, "replies"),
        (T0 + HOUR, "dictation"),
        (T0 + 2 * HOUR, "live"),
        (T0 - DAY + HOUR, "live"),
        (T0 + DAY + HOUR, "replies"),
    ] {
        insert(
            &conn,
            Seed {
                at,
                mode,
                ..Seed::default()
            },
        );
    }
    let rows = voice_by_day(&conn, &custom(T0 - DAY, T0 + 2 * DAY), &ctx(0)).unwrap();
    let order: Vec<(&str, &str)> = rows
        .iter()
        .map(|r| (r.day.as_str(), r.mode.as_str()))
        .collect();
    assert_eq!(
        order,
        [
            ("2026-12-17", "replies"),
            ("2026-12-16", "live"),
            ("2026-12-16", "dictation"),
            ("2026-12-16", "replies"),
            ("2026-12-15", "live"),
        ]
    );
}

#[test]
fn local_is_its_own_series_and_rows_of_a_group_are_summed() {
    let conn = open();
    insert(
        &conn,
        Seed {
            mode: "dictation",
            seconds: 30.0,
            audio_in: 10,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: T0 + HOUR,
            mode: "dictation",
            seconds: 30.0,
            audio_in: 15,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            mode: "dictation",
            provider: "local",
            model: "local",
            seconds: 12.0,
            ..Seed::default()
        },
    );
    let rows = voice_by_day(&conn, &custom(T0, T0 + DAY), &ctx(0)).unwrap();
    assert_eq!(rows.len(), 2);
    let gemini = rows.iter().find(|r| r.provider == "gemini").unwrap();
    assert_eq!((gemini.minutes, gemini.audio_tokens), (1.0, 25));
    let local = rows.iter().find(|r| r.provider == "local").unwrap();
    assert_eq!(local.model, "local");
    assert!(close(local.est_cost_usd, 0.0));
}

#[test]
fn the_local_day_follows_the_zone_offset_including_a_half_hour_zone() {
    let conn = open();
    // 18:29:59Z is 23:59:59 at UTC+05:30; one second later it is the next local day.
    let before = T0 + 18 * HOUR + 29 * 60_000 + 59_000;
    insert(
        &conn,
        Seed {
            at: before,
            ..Seed::default()
        },
    );
    insert(
        &conn,
        Seed {
            at: before + 1000,
            mode: "dictation",
            ..Seed::default()
        },
    );
    let wide = custom(T0 - DAY, T0 + 2 * DAY);

    let days = |tz| -> Vec<String> {
        voice_by_day(&conn, &wide, &ctx(tz))
            .unwrap()
            .into_iter()
            .map(|r| format!("{} {}", r.day, r.mode))
            .collect()
    };
    assert_eq!(days(330), ["2026-12-17 dictation", "2026-12-16 live"]);
    assert_eq!(days(0), ["2026-12-16 live", "2026-12-16 dictation"]);
    // At UTC-03:30 (Newfoundland) both fall earlier in the same local day.
    assert_eq!(days(-210), ["2026-12-16 live", "2026-12-16 dictation"]);
}

#[test]
fn a_zone_west_of_utc_moves_an_early_morning_row_to_the_previous_day() {
    let conn = open();
    insert(
        &conn,
        Seed {
            at: T0 + HOUR,
            ..Seed::default()
        },
    );
    let rows = voice_by_day(&conn, &custom(T0 - DAY, T0 + DAY), &ctx(-300)).unwrap();
    assert_eq!(rows[0].day, "2026-12-15");
}
