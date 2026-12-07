//! Detects a microphone that delivers only digital silence, which is what Windows hands a desktop
//! app when "Let desktop apps access your microphone" is off.

use crate::resample::TARGET_RATE;

/// Exact-zero samples in a row, at 16 kHz, that count as a muted device: one second.
const SILENT_RUN: u64 = TARGET_RATE as u64;

/// Counts the current run of exactly-zero samples. A live microphone always carries some noise,
/// so a threshold above zero would only misfire on quiet rooms.
#[derive(Debug, Default)]
pub struct SilenceDetector {
    zeros: u64,
}

impl SilenceDetector {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feeds 16 kHz samples. Returns `true` only on the sample that completes a one-second run,
    /// so a long silence is reported once; any sound starts a fresh run.
    pub fn feed(&mut self, samples: &[f32]) -> bool {
        let mut tripped = false;
        for &sample in samples {
            if sample == 0.0 {
                self.zeros += 1;
                tripped |= self.zeros == SILENT_RUN;
            } else {
                self.zeros = 0;
            }
        }
        tripped
    }
}

#[cfg(test)]
#[path = "silence.test.rs"]
mod tests;
