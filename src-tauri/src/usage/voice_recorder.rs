// Records voice usage (Live, Dictation, Spoken replies) into `voice_usage`. Callers hold a
// `VoiceUsageRecorder`; the rows are written by the `usage-ingest` thread so no second connection writes.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension};

use super::service::UsageService;
use super::timeutil::iso_date;
use super::voice_prices::estimate_cost;

/// The `voice_usage.model` column holds a label, not free text; longer values are cut.
const MAX_MODEL_CHARS: usize = 64;

/// Names one `voice_usage` row, made by the caller of `start`. A later launch can reissue the
/// same `id`, so writes also match on the start time: they never touch a row they did not open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct RowId {
    id: i64,
    started_at_ms: i64,
}

#[cfg(test)]
impl RowId {
    /// A row id for the fakes that stand in for the recorder.
    pub(crate) fn for_test(id: i64) -> Self {
        Self {
            id,
            started_at_ms: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceMode {
    Live,
    Dictation,
    Replies,
}

impl VoiceMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Live => "live",
            Self::Dictation => "dictation",
            Self::Replies => "replies",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceProvider {
    Gemini,
    Local,
}

impl VoiceProvider {
    fn as_str(self) -> &'static str {
        match self {
            Self::Gemini => "gemini",
            Self::Local => "local",
        }
    }

    /// The inverse of the stored `provider` text; `None` for anything the table should not hold.
    pub fn from_db(value: &str) -> Option<Self> {
        match value {
            "gemini" => Some(Self::Gemini),
            "local" => Some(Self::Local),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndReason {
    Normal,
    IdleClose,
    Limit,
    Error,
}

impl EndReason {
    fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::IdleClose => "idle_close",
            Self::Limit => "limit",
            Self::Error => "error",
        }
    }
}

/// Cumulative token counts for one session or request.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct VoiceCounts {
    pub input_audio: u64,
    pub output_audio: u64,
    pub input_text: u64,
    pub output_text: u64,
}

/// Time source for `started_at_ms`; tests inject a fixed one.
pub trait Clock: Send + Sync {
    fn now_ms(&self) -> i64;
}

/// Wall-clock milliseconds since the Unix epoch.
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
    }
}

/// One write for the `usage-ingest` thread.
pub enum VoiceUsageOp {
    Start {
        row: RowId,
        mode: VoiceMode,
        provider: VoiceProvider,
        model: String,
    },
    Update {
        row: RowId,
        audio_seconds: f64,
        counts: VoiceCounts,
    },
    Finish {
        row: RowId,
        audio_seconds: f64,
        counts: VoiceCounts,
        reason: EndReason,
    },
    Record {
        row: RowId,
        mode: VoiceMode,
        provider: VoiceProvider,
        model: String,
        audio_seconds: f64,
        counts: VoiceCounts,
        reason: EndReason,
    },
}

/// Fire-and-forget handle to the voice usage table.
#[derive(Clone)]
pub struct VoiceUsageRecorder {
    service: Arc<UsageService>,
    clock: Arc<dyn Clock>,
}

impl VoiceUsageRecorder {
    pub fn new(service: Arc<UsageService>, clock: Arc<dyn Clock>) -> Self {
        Self { service, clock }
    }

    /// Queues the opening of a row (end reason `error` until finished) and returns its id at
    /// once. The id is made here, so the caller never waits on the writer, which may be busy
    /// with a scan.
    pub fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> RowId {
        let row = self.new_row();
        self.service.voice(VoiceUsageOp::Start {
            row,
            mode,
            provider,
            model: capped_model(model),
        });
        row
    }

    /// Upserts the latest cumulative counts and seconds; recomputes cost.
    pub fn update(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts) {
        self.service.voice(VoiceUsageOp::Update {
            row,
            audio_seconds,
            counts,
        });
    }

    /// Sets the end reason and the final seconds; recomputes cost.
    pub fn finish(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason) {
        self.service.voice(VoiceUsageOp::Finish {
            row,
            audio_seconds,
            counts,
            reason,
        });
    }

    /// One-shot start + finish for Dictation, Spoken replies and local use.
    pub fn record(
        &self,
        mode: VoiceMode,
        provider: VoiceProvider,
        model: &str,
        audio_seconds: f64,
        counts: VoiceCounts,
        reason: EndReason,
    ) {
        self.service.voice(VoiceUsageOp::Record {
            row: self.new_row(),
            mode,
            provider,
            model: capped_model(model),
            audio_seconds,
            counts,
            reason,
        });
    }

    fn new_row(&self) -> RowId {
        let started_at_ms = self.clock.now_ms();
        RowId {
            id: next_row_id(started_at_ms),
            started_at_ms,
        }
    }
}

/// Process-wide so every recorder handle, and each clone, draws from one sequence.
static LAST_ROW_ID: AtomicI64 = AtomicI64::new(0);

/// A row id no other `start` in this process shares: the clock in microseconds, or one past the
/// previous id when several sessions open in the same millisecond or the clock steps back.
fn next_row_id(now_ms: i64) -> i64 {
    let floor = now_ms.saturating_mul(1000);
    let previous = LAST_ROW_ID
        .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |last| {
            Some(last.saturating_add(1).max(floor))
        })
        .unwrap_or_else(|last| last);
    previous.saturating_add(1).max(floor)
}

/// Keeps a caller-supplied label from bloating the table and the Usage view.
fn capped_model(model: &str) -> String {
    model.chars().take(MAX_MODEL_CHARS).collect()
}

/// Local rows cost 0; a Gemini model without a price row has no cost (`None`), never 0.
fn cost_for(
    provider: VoiceProvider,
    model: &str,
    started_at_ms: i64,
    counts: VoiceCounts,
) -> (Option<f64>, Option<String>) {
    if provider == VoiceProvider::Local {
        return (Some(0.0), None);
    }
    match estimate_cost(model, &iso_date(started_at_ms), counts) {
        Some((cost, date)) => (Some(cost), Some(date.to_string())),
        None => (None, None),
    }
}

fn as_count(n: u64) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

fn as_seconds(s: f64) -> f64 {
    if s.is_finite() && s > 0.0 {
        s
    } else {
        0.0
    }
}

/// Applies one op on the writer thread; failures are logged and the op dropped.
pub(super) fn apply(conn: &Connection, op: VoiceUsageOp) {
    let result = match op {
        VoiceUsageOp::Start {
            row,
            mode,
            provider,
            model,
        } => insert_row(
            conn,
            row,
            mode,
            provider,
            &model,
            0.0,
            VoiceCounts::default(),
            EndReason::Error,
        ),
        VoiceUsageOp::Update {
            row,
            audio_seconds,
            counts,
        } => write_counts(conn, row, audio_seconds, counts, None),
        VoiceUsageOp::Finish {
            row,
            audio_seconds,
            counts,
            reason,
        } => write_counts(conn, row, audio_seconds, counts, Some(reason)),
        VoiceUsageOp::Record {
            row,
            mode,
            provider,
            model,
            audio_seconds,
            counts,
            reason,
        } => insert_row(
            conn,
            row,
            mode,
            provider,
            &model,
            audio_seconds,
            counts,
            reason,
        ),
    };
    if let Err(e) = result {
        log::warn!("voice usage write failed: {e}");
    }
}

#[allow(clippy::too_many_arguments)]
fn insert_row(
    conn: &Connection,
    row: RowId,
    mode: VoiceMode,
    provider: VoiceProvider,
    model: &str,
    audio_seconds: f64,
    counts: VoiceCounts,
    reason: EndReason,
) -> rusqlite::Result<()> {
    let (cost, price_date) = cost_for(provider, model, row.started_at_ms, counts);
    conn.execute(
        "INSERT INTO voice_usage (id, started_at_ms, mode, provider, model, audio_seconds, \
         input_audio_tokens, output_audio_tokens, input_text_tokens, output_text_tokens, \
         est_cost_usd, price_date, end_reason) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            row.id,
            row.started_at_ms,
            mode.as_str(),
            provider.as_str(),
            model,
            as_seconds(audio_seconds),
            as_count(counts.input_audio),
            as_count(counts.output_audio),
            as_count(counts.input_text),
            as_count(counts.output_text),
            cost,
            price_date,
            reason.as_str(),
        ],
    )?;
    Ok(())
}

/// Replaces the counts (they are cumulative) and re-prices from the row's own model and start
/// date; `reason` is left alone when `None`. The row is matched on id and `started_at_ms`, so a
/// session never touches a row another launch wrote under the same id.
fn write_counts(
    conn: &Connection,
    row: RowId,
    audio_seconds: f64,
    counts: VoiceCounts,
    reason: Option<EndReason>,
) -> rusqlite::Result<()> {
    let found: Option<(VoiceProvider, String)> = conn
        .query_row(
            "SELECT provider, model FROM voice_usage WHERE id = ?1 AND started_at_ms = ?2",
            params![row.id, row.started_at_ms],
            |r| {
                let provider: String = r.get(0)?;
                let provider = VoiceProvider::from_db(&provider).ok_or_else(|| {
                    rusqlite::Error::FromSqlConversionFailure(
                        0,
                        rusqlite::types::Type::Text,
                        "provider outside the table's CHECK".into(),
                    )
                })?;
                Ok((provider, r.get(1)?))
            },
        )
        .optional()?;
    let Some((provider, model)) = found else {
        return Ok(());
    };
    let (cost, price_date) = cost_for(provider, &model, row.started_at_ms, counts);
    conn.execute(
        "UPDATE voice_usage SET audio_seconds = ?3, input_audio_tokens = ?4, \
         output_audio_tokens = ?5, input_text_tokens = ?6, output_text_tokens = ?7, \
         est_cost_usd = ?8, price_date = ?9, end_reason = COALESCE(?10, end_reason) \
         WHERE id = ?1 AND started_at_ms = ?2",
        params![
            row.id,
            row.started_at_ms,
            as_seconds(audio_seconds),
            as_count(counts.input_audio),
            as_count(counts.output_audio),
            as_count(counts.input_text),
            as_count(counts.output_text),
            cost,
            price_date,
            reason.map(EndReason::as_str),
        ],
    )?;
    Ok(())
}

#[cfg(test)]
#[path = "voice_recorder.test.rs"]
mod tests;
