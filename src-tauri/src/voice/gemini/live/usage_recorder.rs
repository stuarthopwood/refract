// Feeds one Live session into the `voice_usage` table through the #2933 recorder: a row opens when
// the session starts, follows each `usageMetadata`, and is closed exactly once, by `record` or,
// if the session task died first, by `abandoned`.
use std::sync::{Arc, Mutex, PoisonError};

use super::usage::{
    elapsed_seconds, EndReason, UsageProgress, UsageRecord, UsageSink, UsageSinkError,
};
use crate::usage::voice_recorder::{
    EndReason as RowEndReason, SystemClock, VoiceCounts, VoiceMode, VoiceProvider,
    VoiceUsageRecorder,
};

/// The three recorder calls a Live session makes. `Row` is the recorder's opaque handle, which a
/// fake cannot build, so it stays an associated type.
pub trait VoiceRows: Send + Sync {
    type Row: Copy + Send;

    fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> Self::Row;
    fn update(&self, row: Self::Row, audio_seconds: f64, counts: VoiceCounts);
    fn finish(&self, row: Self::Row, audio_seconds: f64, counts: VoiceCounts, reason: RowEndReason);
}

impl VoiceRows for VoiceUsageRecorder {
    type Row = crate::usage::voice_recorder::RowId;

    fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> Self::Row {
        VoiceUsageRecorder::start(self, mode, provider, model)
    }

    fn update(&self, row: Self::Row, audio_seconds: f64, counts: VoiceCounts) {
        VoiceUsageRecorder::update(self, row, audio_seconds, counts);
    }

    fn finish(
        &self,
        row: Self::Row,
        audio_seconds: f64,
        counts: VoiceCounts,
        reason: RowEndReason,
    ) {
        VoiceUsageRecorder::finish(self, row, audio_seconds, counts, reason);
    }
}

fn row_end_reason(reason: EndReason) -> RowEndReason {
    match reason {
        EndReason::User => RowEndReason::Normal,
        EndReason::IdleTimeout => RowEndReason::IdleClose,
        EndReason::Limit => RowEndReason::Limit,
        EndReason::Error => RowEndReason::Error,
    }
}

struct OpenRow<Row> {
    row: Row,
    latest: UsageProgress,
}

/// One session's usage row. Taking the row out of the lock is what makes the close happen once.
pub struct RecorderSink<R: VoiceRows> {
    rows: R,
    open: Mutex<Option<OpenRow<R::Row>>>,
}

impl<R: VoiceRows> RecorderSink<R> {
    pub fn new(rows: R) -> Self {
        Self {
            rows,
            open: Mutex::new(None),
        }
    }

    // The close can run while a panic unwinds, so a poisoned lock must not panic again.
    fn open(&self) -> std::sync::MutexGuard<'_, Option<OpenRow<R::Row>>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn close(&self, audio_seconds: Option<f64>, reason: RowEndReason) {
        let open = self.open().take();
        if let Some(open) = open {
            self.rows.finish(
                open.row,
                audio_seconds.unwrap_or(open.latest.audio_seconds),
                open.latest.counts,
                reason,
            );
        }
    }
}

impl<R: VoiceRows> UsageSink for RecorderSink<R> {
    fn record(&self, record: UsageRecord) -> Result<(), UsageSinkError> {
        self.close(
            Some(elapsed_seconds(record.started_at, record.ended_at)),
            row_end_reason(record.end_reason),
        );
        Ok(())
    }

    fn started(&self, model: &str) {
        let row = self
            .rows
            .start(VoiceMode::Live, VoiceProvider::Gemini, model);
        *self.open() = Some(OpenRow {
            row,
            latest: UsageProgress {
                audio_seconds: 0.0,
                counts: VoiceCounts::default(),
            },
        });
    }

    fn progress(&self, progress: UsageProgress) {
        if let Some(open) = self.open().as_mut() {
            self.rows
                .update(open.row, progress.audio_seconds, progress.counts);
            open.latest = progress;
        }
    }

    fn abandoned(&self) {
        self.close(None, RowEndReason::Error);
    }
}

/// The production sink, or `None` when the app runs without a usage service (nothing to record to).
pub fn shared_sink() -> Option<Arc<dyn UsageSink>> {
    let service = crate::usage::shared()?;
    let recorder = VoiceUsageRecorder::new(service, Arc::new(SystemClock));
    Some(Arc::new(RecorderSink::new(recorder)))
}

#[cfg(test)]
#[path = "usage_recorder.test.rs"]
mod tests;
