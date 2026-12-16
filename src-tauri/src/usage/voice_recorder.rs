// Records voice usage (Live, Dictation, Spoken replies) into `voice_usage`. Callers hold a
// `VoiceUsageRecorder`; the rows are written by the `usage-ingest` thread so no second connection writes.

use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};

use super::service::UsageService;
use super::timeutil::iso_date;
use super::voice_prices::estimate_cost;

/// How long `start` waits for the writer's row id before the session goes unrecorded.
const START_TIMEOUT: Duration = Duration::from_secs(2);

/// A `voice_usage` row id; `NO_ROW` means the writer could not open a row, and later calls skip it.
pub type RowId = i64;
pub const NO_ROW: RowId = 0;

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
        started_at_ms: i64,
        mode: VoiceMode,
        provider: VoiceProvider,
        model: String,
        reply: Sender<RowId>,
    },
    Update {
        id: RowId,
        audio_seconds: f64,
        counts: VoiceCounts,
    },
    Finish {
        id: RowId,
        audio_seconds: f64,
        counts: VoiceCounts,
        reason: EndReason,
    },
    Record {
        started_at_ms: i64,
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

    /// Opens a row (end reason `error` until finished) and returns its id, or `NO_ROW` when the
    /// usage database cannot take it.
    pub fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> RowId {
        let (reply, rx) = channel();
        self.service.voice(VoiceUsageOp::Start {
            started_at_ms: self.clock.now_ms(),
            mode,
            provider,
            model: model.to_string(),
            reply,
        });
        match rx.recv_timeout(START_TIMEOUT) {
            Ok(id) => id,
            Err(e) => {
                log::warn!("voice usage row not opened: {e}");
                NO_ROW
            }
        }
    }

    /// Upserts the latest cumulative counts and seconds; recomputes cost.
    pub fn update(&self, id: RowId, audio_seconds: f64, counts: VoiceCounts) {
        if id != NO_ROW {
            self.service.voice(VoiceUsageOp::Update {
                id,
                audio_seconds,
                counts,
            });
        }
    }

    /// Sets the end reason and the final seconds; recomputes cost.
    pub fn finish(&self, id: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason) {
        if id != NO_ROW {
            self.service.voice(VoiceUsageOp::Finish {
                id,
                audio_seconds,
                counts,
                reason,
            });
        }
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
            started_at_ms: self.clock.now_ms(),
            mode,
            provider,
            model: model.to_string(),
            audio_seconds,
            counts,
            reason,
        });
    }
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
            started_at_ms,
            mode,
            provider,
            model,
            reply,
        } => start_row(conn, started_at_ms, mode, provider, &model, &reply),
        VoiceUsageOp::Update {
            id,
            audio_seconds,
            counts,
        } => write_counts(conn, id, audio_seconds, counts, None),
        VoiceUsageOp::Finish {
            id,
            audio_seconds,
            counts,
            reason,
        } => write_counts(conn, id, audio_seconds, counts, Some(reason)),
        VoiceUsageOp::Record {
            started_at_ms,
            mode,
            provider,
            model,
            audio_seconds,
            counts,
            reason,
        } => insert_row(
            conn,
            started_at_ms,
            mode,
            provider,
            &model,
            audio_seconds,
            counts,
            reason,
        )
        .map(|_| ()),
    };
    if let Err(e) = result {
        log::warn!("voice usage write failed: {e}");
    }
}

/// Opens the row as `error`, so a session that never finishes is already closed. If the caller
/// stopped waiting, the row is removed rather than left behind with no owner.
fn start_row(
    conn: &Connection,
    started_at_ms: i64,
    mode: VoiceMode,
    provider: VoiceProvider,
    model: &str,
    reply: &Sender<RowId>,
) -> rusqlite::Result<()> {
    let id = insert_row(
        conn,
        started_at_ms,
        mode,
        provider,
        model,
        0.0,
        VoiceCounts::default(),
        EndReason::Error,
    )?;
    if reply.send(id).is_err() {
        conn.execute("DELETE FROM voice_usage WHERE id = ?1", [id])?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn insert_row(
    conn: &Connection,
    started_at_ms: i64,
    mode: VoiceMode,
    provider: VoiceProvider,
    model: &str,
    audio_seconds: f64,
    counts: VoiceCounts,
    reason: EndReason,
) -> rusqlite::Result<RowId> {
    let (cost, price_date) = cost_for(provider, model, started_at_ms, counts);
    conn.execute(
        "INSERT INTO voice_usage (started_at_ms, mode, provider, model, audio_seconds, \
         input_audio_tokens, output_audio_tokens, input_text_tokens, output_text_tokens, \
         est_cost_usd, price_date, end_reason) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            started_at_ms,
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
    Ok(conn.last_insert_rowid())
}

/// Replaces the counts (they are cumulative) and re-prices from the row's own model and start
/// date; `reason` is left alone when `None`.
fn write_counts(
    conn: &Connection,
    id: RowId,
    audio_seconds: f64,
    counts: VoiceCounts,
    reason: Option<EndReason>,
) -> rusqlite::Result<()> {
    let row: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT provider, model, started_at_ms FROM voice_usage WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((provider, model, started_at_ms)) = row else {
        return Ok(());
    };
    let provider = if provider == "local" {
        VoiceProvider::Local
    } else {
        VoiceProvider::Gemini
    };
    let (cost, price_date) = cost_for(provider, &model, started_at_ms, counts);
    conn.execute(
        "UPDATE voice_usage SET audio_seconds = ?2, input_audio_tokens = ?3, \
         output_audio_tokens = ?4, input_text_tokens = ?5, output_text_tokens = ?6, \
         est_cost_usd = ?7, price_date = ?8, end_reason = COALESCE(?9, end_reason) \
         WHERE id = ?1",
        params![
            id,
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
