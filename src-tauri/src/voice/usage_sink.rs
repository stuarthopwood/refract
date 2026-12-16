//! Where local Dictation and Spoken replies are counted. The manager only knows this trait, so the
//! voice tests never open a usage database.

use std::sync::Arc;
use std::time::Duration;

use super::manager::{Inner, VoiceManager};
use super::spawn::Spawner;
use crate::usage::voice_recorder::{
    EndReason, SystemClock, VoiceCounts, VoiceMode, VoiceProvider, VoiceUsageRecorder,
};

/// The model label of every local row; local use has no token counts and no price.
const LOCAL_MODEL: &str = "local";

/// Receives one finished piece of local voice use: its mode and the audio it covered.
pub trait LocalUsage: Send + Sync {
    fn record(&self, mode: VoiceMode, audio_ms: u64);
}

/// What one local use is stored as.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct LocalRecord {
    pub mode: VoiceMode,
    pub provider: VoiceProvider,
    pub model: &'static str,
    pub audio_seconds: f64,
    pub counts: VoiceCounts,
    pub reason: EndReason,
}

/// Local use has no tokens and no price, so only the mode and the audio length vary.
pub(super) fn local_record(mode: VoiceMode, audio_ms: u64) -> LocalRecord {
    LocalRecord {
        mode,
        provider: VoiceProvider::Local,
        model: LOCAL_MODEL,
        audio_seconds: Duration::from_millis(audio_ms).as_secs_f64(),
        counts: VoiceCounts::default(),
        reason: EndReason::Normal,
    }
}

/// Writes local use to `voice_usage` through the app's usage service.
pub struct RecorderUsage;

impl LocalUsage for RecorderUsage {
    fn record(&self, mode: VoiceMode, audio_ms: u64) {
        let Some(service) = crate::usage::shared() else {
            log::warn!("local voice use not counted: the usage service is not running");
            return;
        };
        let r = local_record(mode, audio_ms);
        VoiceUsageRecorder::new(service, Arc::new(SystemClock)).record(
            r.mode,
            r.provider,
            r.model,
            r.audio_seconds,
            r.counts,
            r.reason,
        );
    }
}

impl<S: Spawner> VoiceManager<S> {
    /// Counts the local Dictation and Spoken replies this manager runs. Set once, before use.
    #[must_use]
    pub fn with_usage(self, usage: Arc<dyn LocalUsage>) -> Self {
        let _ = self.inner().usage.set(usage);
        self
    }
}

impl<S: Spawner> Inner<S> {
    pub(super) fn record_local(&self, mode: VoiceMode, audio_ms: u64) {
        if let Some(usage) = self.usage.get() {
            usage.record(mode, audio_ms);
        }
    }
}

#[cfg(test)]
#[path = "usage_sink.test.rs"]
mod tests;
