//! Where Gemini voice use is counted. The manager only knows `CloudUsage`, so the voice tests
//! inject a fake instead of opening a usage database.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::Value;

use super::manager::{Active, Inner, VoiceManager};
use super::spawn::Spawner;
use crate::usage::voice_metadata::parse_usage_metadata;
use crate::usage::voice_recorder::{
    EndReason, RowId, SystemClock, VoiceCounts, VoiceMode, VoiceProvider, VoiceUsageRecorder,
};

/// Opens, updates and closes one `voice_usage` row per Gemini use.
pub trait CloudUsage: Send + Sync {
    /// `None` when nothing can count the use; the caller then goes on uncounted.
    fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> Option<RowId>;
    fn update(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts);
    fn finish(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason);
}

/// Writes Gemini use to `voice_usage` through the app's usage service.
pub struct RecorderCloudUsage;

fn recorder() -> Option<VoiceUsageRecorder> {
    crate::usage::shared().map(|service| VoiceUsageRecorder::new(service, Arc::new(SystemClock)))
}

impl CloudUsage for RecorderCloudUsage {
    fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> Option<RowId> {
        let Some(recorder) = recorder() else {
            log::warn!("Gemini voice use not counted: the usage service is not running");
            return None;
        };
        Some(recorder.start(mode, provider, model))
    }

    fn update(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts) {
        if let Some(recorder) = recorder() {
            recorder.update(row, audio_seconds, counts);
        }
    }

    fn finish(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason) {
        if let Some(recorder) = recorder() {
            recorder.finish(row, audio_seconds, counts, reason);
        }
    }
}

/// One open row. It finishes exactly once: the first `finish` or `cancelled` wins, and a row
/// dropped still open (a failure or app teardown ended the use) finishes as an error.
pub(super) struct UsageRow {
    usage: Arc<dyn CloudUsage>,
    row: RowId,
    /// Set when the recording hit its length cap, so a clean finish reads as `Limit`.
    hit_limit: AtomicBool,
    /// The audio seconds recorded so far while the row is open; `None` once it is finished.
    open: Mutex<Option<f64>>,
}

impl UsageRow {
    /// Opens a Gemini row on `usage`; `None` when it cannot count the use.
    pub(super) fn open(
        usage: &Arc<dyn CloudUsage>,
        mode: VoiceMode,
        model: &str,
    ) -> Option<Arc<Self>> {
        let row = usage.start(mode, VoiceProvider::Gemini, model)?;
        Some(Arc::new(Self {
            usage: Arc::clone(usage),
            row,
            hit_limit: AtomicBool::new(false),
            open: Mutex::new(Some(0.0)),
        }))
    }

    /// Keeps the recorded seconds on the row before the call that bills them completes.
    pub(super) fn record_audio(&self, seconds: f64) {
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(stored) = open.as_mut() {
            *stored = seconds;
            self.usage.update(self.row, seconds, VoiceCounts::default());
        }
    }

    /// The end reason of a use Gemini answered: the cap when it cut the recording, else normal.
    pub(super) fn success_reason(&self) -> EndReason {
        if self.hit_limit.load(Ordering::Relaxed) {
            EndReason::Limit
        } else {
            EndReason::Normal
        }
    }

    /// Closes the row with what Gemini reported; a zero `audio_seconds` keeps the recorded ones.
    pub(super) fn finish(
        &self,
        audio_seconds: f64,
        usage_metadata: Option<&Value>,
        reason: EndReason,
    ) {
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(recorded) = open.take() else {
            return;
        };
        let seconds = if audio_seconds > 0.0 {
            audio_seconds
        } else {
            recorded
        };
        let counts = usage_metadata.map(parse_usage_metadata).unwrap_or_default();
        self.usage.finish(self.row, seconds, counts, reason);
    }

    /// Closes a row whose use the user ended before anything was billed.
    pub(super) fn cancelled(&self) {
        self.finish(0.0, None, EndReason::Normal);
    }
}

impl Drop for UsageRow {
    fn drop(&mut self) {
        self.finish(0.0, None, EndReason::Error);
    }
}

impl<S: Spawner> VoiceManager<S> {
    /// Counts the Gemini Dictation this manager runs. Set once, before use.
    #[must_use]
    pub fn with_cloud_usage(self, usage: Arc<dyn CloudUsage>) -> Self {
        let _ = self.inner().cloud_usage.set(usage);
        self
    }

    /// The sink set by `with_cloud_usage`, for the parts that count Gemini use themselves.
    pub(super) fn cloud_usage_sink(&self) -> Option<Arc<dyn CloudUsage>> {
        self.inner().cloud_usage.get().cloned()
    }
}

impl<S: Spawner> Inner<S> {
    /// Opens a Gemini row for `mode`; `None` when no usage sink is set or it cannot count.
    pub(super) fn open_usage(&self, mode: VoiceMode, model: &str) -> Option<Arc<UsageRow>> {
        let usage = self.cloud_usage.get()?;
        UsageRow::open(usage, mode, model)
    }

    /// Notes that recording `seq` was stopped by the length cap rather than by the user.
    pub(super) fn mark_limit(&self, seq: u64) {
        let state = self.lock();
        if let Some(row) = state
            .active
            .as_ref()
            .filter(|active| active.seq == seq)
            .and_then(|active| active.usage.as_ref())
        {
            row.hit_limit.store(true, Ordering::Relaxed);
        }
    }
}

impl Active {
    /// Closes the row of a recording the user ended before Gemini heard anything.
    pub(super) fn usage_cancelled(&self) {
        if let Some(row) = &self.usage {
            row.cancelled();
        }
    }
}
