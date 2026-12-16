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
                conn.query_row("SELECT id FROM voice_usage WHERE id = ?1", [id], |r| r.get(0));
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
    assert_eq!(got[0].counts, [30_000, 12_000, 2_000, 1_000]);
    assert_eq!(got[0].audio_seconds, 120.0);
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
