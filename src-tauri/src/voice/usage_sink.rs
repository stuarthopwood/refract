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

/// Writes local use to `voice_usage` through the app's usage service.
pub struct RecorderUsage;

impl LocalUsage for RecorderUsage {
    fn record(&self, mode: VoiceMode, audio_ms: u64) {
        VoiceUsageRecorder::new(crate::ipc::usage::usage_service(), Arc::new(SystemClock)).record(
            mode,
            VoiceProvider::Local,
            LOCAL_MODEL,
            Duration::from_millis(audio_ms).as_secs_f64(),
            VoiceCounts::default(),
            EndReason::Normal,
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
