// Drives the real writer thread against a scratch `usage.db`; a later `start` call is the barrier
// that proves earlier fire-and-forget writes landed, because the channel is ordered.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};

use rusqlite::Connection;

use super::super::project_label::ProjectIndex;
use super::super::schema;
use super::super::service::UsageStatus;
use super::super::timeutil::parse_iso_ms;
use super::*;

struct FakeClock(AtomicI64);

impl FakeClock {
    fn at(date: &str) -> Arc<Self> {
        Arc::new(Self(AtomicI64::new(parse_iso_ms(date).unwrap())))
    }

    /// Moves the clock; a started row keeps pricing from its own `started_at_ms`.
    fn set(&self, date: &str) {
        self.0.store(parse_iso_ms(date).unwrap(), Ordering::SeqCst);
    }
}

impl Clock for FakeClock {
    fn now_ms(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

const BARRIER_MODEL: &str = "barrier";

#[derive(Debug)]
struct Row {
    mode: String,
    provider: String,
    model: String,
    audio_seconds: f64,
    counts: [i64; 4],
    cost: Option<f64>,
    price_date: Option<String>,
    end_reason: String,
}

fn scratch_dir(label: &str) -> PathBuf {
    let dir = crate::test_scratch::path(label);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn service_at(db: PathBuf) -> Arc<UsageService> {
    let dir = db.parent().unwrap().to_path_buf();
    Arc::new(UsageService::with_paths(
        dir.join("sessions"),
        dir.join("copilot"),
        db,
        Arc::new(|_: &UsageStatus| {}),
        Arc::new(ProjectIndex::default),
    ))
}

fn recorder(db: &Path, clock: Arc<FakeClock>) -> VoiceUsageRecorder {
    VoiceUsageRecorder::new(service_at(db.to_path_buf()), clock)
}

/// Waits for every earlier op to be applied: `start` does not wait, but the writer applies ops in
/// order, so once the barrier row exists everything queued before it has been written.
fn flush(rec: &VoiceUsageRecorder, db: &Path) {
    let id = rec.start(VoiceMode::Live, VoiceProvider::Local, BARRIER_MODEL);
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while std::time::Instant::now() < deadline {
        if let Ok(conn) = schema::open_db(db) {
            let found: Result<i64, _> =
                conn.query_row("SELECT id FROM voice_usage WHERE id = ?1", [id.id], |r| {
                    r.get(0)
                });
            if found.is_ok() {
                return;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("the writer did not apply the barrier row");
}

fn rows(db: &Path) -> Vec<Row> {
    let conn: Connection = schema::open_db(db).unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT mode, provider, model, audio_seconds, input_audio_tokens, output_audio_tokens, \
             input_text_tokens, output_text_tokens, est_cost_usd, price_date, end_reason \
             FROM voice_usage WHERE model <> ?1 ORDER BY id",
        )
        .unwrap();
    stmt.query_map([BARRIER_MODEL], |r| {
        Ok(Row {
            mode: r.get(0)?,
            provider: r.get(1)?,
            model: r.get(2)?,
            audio_seconds: r.get(3)?,
            counts: [r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?],
            cost: r.get(8)?,
            price_date: r.get(9)?,
            end_reason: r.get(10)?,
        })
    })
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

fn counts(ia: u64, oa: u64, it: u64, ot: u64) -> VoiceCounts {
    VoiceCounts {
        input_audio: ia,
        output_audio: oa,
        input_text: it,
        output_text: ot,
    }
}

#[test]
fn record_writes_one_priced_row_each_for_live_dictation_and_replies() {
    let db = scratch_dir("rec-record").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    rec.record(
        VoiceMode::Live,
        VoiceProvider::Gemini,
        "gemini-4-live",
        120.0,
        counts(30_000, 12_000, 2_000, 1_000),
        EndReason::Normal,
    );
    rec.record(
        VoiceMode::Dictation,
        VoiceProvider::Gemini,
        "gemini-transcribe-1",
        60.0,
        counts(1_500, 0, 0, 200),
        EndReason::Normal,
    );
    rec.record(
        VoiceMode::Replies,
        VoiceProvider::Gemini,
        "gemini-3.8-flash-tts",
        400.0,
        counts(0, 10_000, 200, 0),
        EndReason::Normal,
    );
    flush(&rec, &db);

    let got = rows(&db);
    assert_eq!(got.len(), 3);
    let modes: Vec<_> = got.iter().map(|r| r.mode.as_str()).collect();
    assert_eq!(modes, ["live", "dictation", "replies"]);
    let costs: Vec<_> = got.iter().map(|r| r.cost.unwrap()).collect();
    for (cost, want) in costs.iter().zip([0.24, 0.003375, 0.0901]) {
        assert!((cost - want).abs() < 1e-9, "{cost} vs {want}");
    }
    let seen: Vec<_> = got
        .iter()
        .map(|r| (r.provider.as_str(), r.model.as_str(), r.audio_seconds))
        .collect();
    assert_eq!(
        seen,
        [
            ("gemini", "gemini-4-live", 120.0),
            ("gemini", "gemini-transcribe-1", 60.0),
            ("gemini", "gemini-3.8-flash-tts", 400.0),
        ]
    );
    assert_eq!(got[0].counts, [30_000, 12_000, 2_000, 1_000]);
    assert_eq!(got[1].counts, [1_500, 0, 0, 200]);
    assert_eq!(got[2].counts, [0, 10_000, 200, 0]);
    assert!(got
        .iter()
        .all(|r| r.price_date.is_some() && r.end_reason == "normal"));
}

#[test]
fn start_then_repeated_updates_leave_one_row_with_the_last_counts() {
    let db = scratch_dir("rec-update").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    let id = rec.start(VoiceMode::Live, VoiceProvider::Gemini, "gemini-4-live");
    rec.update(id, 10.0, counts(1_000, 500, 100, 50));
    rec.update(id, 20.0, counts(2_000, 900, 150, 80));
    rec.update(id, 30.0, counts(30_000, 12_000, 2_000, 1_000));
    flush(&rec, &db);

    let got = rows(&db);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].counts, [30_000, 12_000, 2_000, 1_000]);
    assert_eq!(got[0].audio_seconds, 30.0);
    assert!((got[0].cost.unwrap() - 0.24).abs() < 1e-9);
    assert_eq!(got[0].end_reason, "error");

    rec.finish(
        id,
        31.0,
        counts(30_000, 12_000, 2_000, 1_000),
        EndReason::IdleClose,
    );
    flush(&rec, &db);
    let got = rows(&db);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].end_reason, "idle_close");
    assert_eq!(got[0].audio_seconds, 31.0);
}

#[test]
fn finish_with_error_keeps_the_counts() {
    let db = scratch_dir("rec-finish-error").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    let id = rec.start(VoiceMode::Live, VoiceProvider::Gemini, "gemini-4-live");
    rec.update(id, 5.0, counts(100, 200, 300, 400));
    rec.finish(id, 6.0, counts(100, 200, 300, 400), EndReason::Error);
    flush(&rec, &db);

    let got = rows(&db);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].end_reason, "error");
    assert_eq!(got[0].counts, [100, 200, 300, 400]);
    assert_eq!(got[0].audio_seconds, 6.0);
}

#[test]
fn local_rows_have_zero_tokens_and_zero_cost() {
    let db = scratch_dir("rec-local").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    rec.record(
        VoiceMode::Dictation,
        VoiceProvider::Local,
        "local-whisper",
        12.5,
        VoiceCounts::default(),
        EndReason::Normal,
    );
    flush(&rec, &db);

    let got = rows(&db);
    assert_eq!(got.len(), 1);
    assert_eq!(got[0].provider, "local");
    assert_eq!(got[0].counts, [0, 0, 0, 0]);
    assert_eq!(got[0].cost, Some(0.0));
    assert_eq!(got[0].price_date, None);
    assert_eq!(got[0].audio_seconds, 12.5);
}

#[test]
fn unknown_model_has_no_cost_but_keeps_its_tokens() {
    let db = scratch_dir("rec-unknown").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    rec.record(
        VoiceMode::Live,
        VoiceProvider::Gemini,
        "gemini-x-unlisted",
        10.0,
        counts(7, 8, 9, 10),
        EndReason::Normal,
    );
    let id = rec.start(VoiceMode::Live, VoiceProvider::Gemini, "gemini-x-unlisted");
    rec.update(id, 3.0, counts(1, 2, 3, 4));
    flush(&rec, &db);

    let got = rows(&db);
    assert_eq!(got.len(), 2);
    assert!(got
        .iter()
        .all(|r| r.cost.is_none() && r.price_date.is_none()));
    assert_eq!(got[0].model, "gemini-x-unlisted");
    assert_eq!(got[0].counts, [7, 8, 9, 10]);
    assert_eq!(got[1].counts, [1, 2, 3, 4]);
}

#[test]
fn an_unfinished_row_is_an_error_row_with_its_last_counts_after_a_restart() {
    let db = scratch_dir("rec-restart").join("usage.db");
    {
        let rec = recorder(&db, FakeClock::at("2026-12-20"));
        let done = rec.start(VoiceMode::Live, VoiceProvider::Gemini, "gemini-4-live");
        rec.finish(done, 8.0, counts(1, 1, 1, 1), EndReason::Normal);
        let cut = rec.start(VoiceMode::Live, VoiceProvider::Gemini, "gemini-4-live");
        rec.update(cut, 9.0, counts(5, 6, 7, 8));
        flush(&rec, &db);
    }

    // A new service stands in for the next app launch; the killed session never called `finish`.
    let rec = recorder(&db, FakeClock::at("2026-12-21"));
    flush(&rec, &db);
    let got = rows(&db);
    assert_eq!(got.len(), 2);
    assert_eq!(got[0].end_reason, "normal");
    assert_eq!(got[1].end_reason, "error");
    assert_eq!(got[1].counts, [5, 6, 7, 8]);
    assert_eq!(got[1].audio_seconds, 9.0);
}

const PROMO_DATE: &str = "2026-01-01";
const NEW_RATE_DATE: &str = "2027-01-01";

fn close(got: Option<f64>, want: f64) -> bool {
    got.is_some_and(|g| (g - want).abs() < 1e-9)
}

#[test]
fn update_and_finish_price_at_the_start_date_not_the_clock_now() {
    let db = scratch_dir("rec-start-date").join("usage.db");
    let clock = FakeClock::at("2026-12-31");
    let rec = recorder(&db, clock.clone());
    let used = counts(0, 10_000, 200, 0);
    let replies = rec.start(
        VoiceMode::Replies,
        VoiceProvider::Gemini,
        "gemini-3.8-flash-tts",
    );
    let live = rec.start(
        VoiceMode::Live,
        VoiceProvider::Gemini,
        "gemini-3.8-flash-lite-tts",
    );
    rec.update(replies, 400.0, used);
    rec.update(live, 400.0, used);
    flush(&rec, &db);
    let got = rows(&db);
    assert!(close(got[0].cost, 0.0901), "{:?}", got[0].cost);
    assert!(close(got[1].cost, 0.0601), "{:?}", got[1].cost);

    clock.set("2027-01-01");
    rec.finish(replies, 401.0, used, EndReason::Normal);
    rec.finish(live, 401.0, used, EndReason::Normal);
    flush(&rec, &db);
    let got = rows(&db);
    assert!(
        close(got[0].cost, 0.0901),
        "promo rate kept: {:?}",
        got[0].cost
    );
    assert!(
        close(got[1].cost, 0.0601),
        "promo rate kept: {:?}",
        got[1].cost
    );
    assert!(got
        .iter()
        .all(|r| r.price_date.as_deref() == Some(PROMO_DATE)));
    assert!(got.iter().all(|r| r.end_reason == "normal"));

    clock.set("2027-01-02");
    let later = rec.start(
        VoiceMode::Replies,
        VoiceProvider::Gemini,
        "gemini-3.8-flash-tts",
    );
    rec.finish(later, 400.0, used, EndReason::Normal);
    flush(&rec, &db);
    let got = rows(&db);
    assert_eq!(got.len(), 3);
    assert!(close(got[2].cost, 0.1802), "new rate: {:?}", got[2].cost);
    assert_eq!(got[2].price_date.as_deref(), Some(NEW_RATE_DATE));
}

#[test]
fn record_prices_at_the_clock_date_when_the_row_is_written() {
    let db = scratch_dir("rec-record-date").join("usage.db");
    let clock = FakeClock::at("2026-12-31");
    let rec = recorder(&db, clock.clone());
    let used = counts(0, 10_000, 200, 0);
    rec.record(
        VoiceMode::Replies,
        VoiceProvider::Gemini,
        "gemini-3.8-flash-tts",
        400.0,
        used,
        EndReason::Normal,
    );
    clock.set("2027-01-02");
    rec.record(
        VoiceMode::Replies,
        VoiceProvider::Gemini,
        "gemini-3.8-flash-tts",
        400.0,
        used,
        EndReason::Normal,
    );
    flush(&rec, &db);
    let got = rows(&db);
    assert!(close(got[0].cost, 0.0901));
    assert_eq!(got[0].price_date.as_deref(), Some(PROMO_DATE));
    assert!(close(got[1].cost, 0.1802));
    assert_eq!(got[1].price_date.as_deref(), Some(NEW_RATE_DATE));
}

#[test]
fn start_returns_at_once_when_the_database_cannot_be_opened() {
    let dir = scratch_dir("rec-unopenable");
    let blocker = dir.join("not-a-folder");
    std::fs::write(&blocker, b"x").unwrap();
    // A file where the parent folder should be: `open_db` can never succeed.
    let rec = recorder(&blocker.join("usage.db"), FakeClock::at("2026-12-20"));

    let began = std::time::Instant::now();
    let ids: Vec<RowId> = (0..20)
        .map(|_| rec.start(VoiceMode::Live, VoiceProvider::Local, "local"))
        .collect();
    rec.update(ids[0], 1.0, VoiceCounts::default());
    rec.finish(ids[0], 1.0, VoiceCounts::default(), EndReason::Normal);
    rec.record(
        VoiceMode::Dictation,
        VoiceProvider::Local,
        "local",
        1.0,
        VoiceCounts::default(),
        EndReason::Normal,
    );
    assert!(
        began.elapsed() < std::time::Duration::from_millis(200),
        "start waited on the writer: {:?}",
        began.elapsed()
    );
    assert!(ids.windows(2).all(|w| w[0] < w[1]), "{ids:?}");
}

#[test]
fn start_and_record_in_the_same_millisecond_get_distinct_rows() {
    let db = scratch_dir("rec-same-ms").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    let first = rec.start(VoiceMode::Live, VoiceProvider::Local, "local-a");
    rec.record(
        VoiceMode::Dictation,
        VoiceProvider::Local,
        "local-b",
        1.0,
        VoiceCounts::default(),
        EndReason::Normal,
    );
    let second = rec.start(VoiceMode::Live, VoiceProvider::Local, "local-c");
    rec.record(
        VoiceMode::Replies,
        VoiceProvider::Local,
        "local-d",
        1.0,
        VoiceCounts::default(),
        EndReason::Normal,
    );
    flush(&rec, &db);
    assert!(first < second);
    let models: Vec<_> = rows(&db).into_iter().map(|r| r.model).collect();
    assert_eq!(models, ["local-a", "local-b", "local-c", "local-d"]);
}

#[test]
fn next_row_id_is_unique_within_a_millisecond_and_across_a_clock_step_back() {
    let now = parse_iso_ms("2026-12-20").unwrap();
    let a = next_row_id(now);
    let b = next_row_id(now);
    let c = next_row_id(now - 60_000);
    assert!(
        a >= now * 1000,
        "an id is at least the clock in microseconds"
    );
    assert!(a < b && b < c, "{a} {b} {c}");
}

#[test]
fn capped_model_cuts_long_labels_on_a_char_boundary_and_keeps_short_ones() {
    assert_eq!(capped_model("gemini-4-live"), "gemini-4-live");
    assert_eq!(capped_model(""), "");
    let exact = "m".repeat(MAX_MODEL_CHARS);
    assert_eq!(capped_model(&exact), exact);
    assert_eq!(capped_model(&"m".repeat(100)), exact);
    assert_eq!(capped_model(&"é".repeat(100)), "é".repeat(MAX_MODEL_CHARS));
    assert_eq!(capped_model(&"🎙".repeat(65)), "🎙".repeat(MAX_MODEL_CHARS));
}

#[test]
fn a_long_model_label_is_stored_capped() {
    let db = scratch_dir("rec-long-model").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    rec.start(VoiceMode::Live, VoiceProvider::Local, &"x".repeat(100));
    rec.record(
        VoiceMode::Dictation,
        VoiceProvider::Local,
        &"é".repeat(100),
        1.0,
        VoiceCounts::default(),
        EndReason::Normal,
    );
    flush(&rec, &db);
    let got = rows(&db);
    assert_eq!(got[0].model, "x".repeat(MAX_MODEL_CHARS));
    assert_eq!(got[1].model, "é".repeat(MAX_MODEL_CHARS));
}

#[test]
fn a_reissued_row_id_never_lets_a_later_session_overwrite_the_earlier_row() {
    let db = scratch_dir("rec-reissued-id").join("usage.db");
    let rec = recorder(&db, FakeClock::at("2026-12-20"));
    let first = rec.start(VoiceMode::Live, VoiceProvider::Gemini, "gemini-4-live");
    rec.update(first, 10.0, counts(1_000, 500, 100, 50));
    flush(&rec, &db);
    let before = rows(&db);

    // A restarted process can hand out the same id for a session that opens at another time.
    let reissued = RowId {
        id: first.id,
        started_at_ms: first.started_at_ms + 60_000,
    };
    rec.service.voice(VoiceUsageOp::Start {
        row: reissued,
        mode: VoiceMode::Dictation,
        provider: VoiceProvider::Local,
        model: "collider".to_string(),
    });
    rec.update(reissued, 99.0, counts(7, 8, 9, 10));
    rec.finish(reissued, 99.0, counts(7, 8, 9, 10), EndReason::Normal);
    flush(&rec, &db);

    let after = rows(&db);
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].model, before[0].model);
    assert_eq!(after[0].provider, "gemini");
    assert_eq!(after[0].counts, [1_000, 500, 100, 50]);
    assert_eq!(after[0].audio_seconds, 10.0);
    assert_eq!(after[0].cost, before[0].cost);
    assert_eq!(after[0].end_reason, "error");

    rec.finish(first, 11.0, counts(1_000, 500, 100, 50), EndReason::Normal);
    flush(&rec, &db);
    assert_eq!(rows(&db)[0].end_reason, "normal");
}

#[test]
fn from_db_reads_back_only_the_providers_the_table_holds() {
    assert_eq!(
        VoiceProvider::from_db("gemini"),
        Some(VoiceProvider::Gemini)
    );
    assert_eq!(VoiceProvider::from_db("local"), Some(VoiceProvider::Local));
    for other in ["", "Gemini", "openai", "gemini "] {
        assert_eq!(VoiceProvider::from_db(other), None, "{other:?}");
    }
    for provider in [VoiceProvider::Gemini, VoiceProvider::Local] {
        assert_eq!(VoiceProvider::from_db(provider.as_str()), Some(provider));
    }
}
