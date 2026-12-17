//! One push-to-talk take: what the loop keeps of the microphone while the key is held.

use crate::protocol::{encode_pcm16, CaptureMode, Event, AUDIO_CHUNK_BYTES};
use crate::resample::TARGET_RATE;
use crate::segment::Segmenter;
use crate::silence::SilenceDetector;

/// Longest clip an audio-mode take keeps; the host enforces the same bound on what it receives.
pub(super) const MAX_CLIP_SECONDS: usize = 300;

const MAX_CLIP_SAMPLES: usize = MAX_CLIP_SECONDS * TARGET_RATE as usize;

pub(super) struct Recording {
    /// Numbers this recording's jobs; the worker drops a cancelled take's queued segments.
    pub take: u64,
    pub segmenter: Segmenter,
    pub total_samples: usize,
    pub reported_silent: bool,
    pub heard_sound: bool,
    pub disconnected: bool,
    silence: SilenceDetector,
    /// The 16 kHz samples of an audio-mode take; stays empty when the sidecar transcribes.
    clip: Vec<f32>,
    keeps_clip: bool,
}

impl Recording {
    pub fn new(take: u64, capture: CaptureMode) -> Self {
        Self {
            take,
            segmenter: Segmenter::new(),
            total_samples: 0,
            silence: SilenceDetector::new(),
            heard_sound: false,
            reported_silent: false,
            disconnected: false,
            clip: Vec::new(),
            keeps_clip: matches!(capture, CaptureMode::Audio),
        }
    }

    /// Whether this take hands the audio back instead of transcribing it.
    pub fn keeps_clip(&self) -> bool {
        self.keeps_clip
    }

    /// Keeps `chunk`. Returns whether it completed a second of digital silence, and the phrases
    /// it closed (none when the take keeps the clip, which skips the segmenter).
    pub fn absorb(&mut self, chunk: &[f32]) -> (bool, Vec<Vec<f32>>) {
        self.heard_sound |= chunk.iter().any(|s| *s != 0.0);
        let tripped = self.silence.feed(chunk);
        self.reported_silent |= tripped;
        self.total_samples += chunk.len();
        if self.keeps_clip {
            let room = MAX_CLIP_SAMPLES - self.clip.len();
            self.clip.extend_from_slice(&chunk[..chunk.len().min(room)]);
            return (tripped, Vec::new());
        }
        (tripped, self.segmenter.feed(chunk))
    }

    /// The clip as `audioChunk` events of at most `AUDIO_CHUNK_BYTES` of PCM each, in order,
    /// then the closing `audioEnd`, all keyed by the `stop` command's `id`.
    pub fn clip_events(&self, id: u64) -> Vec<Event> {
        let mut events: Vec<Event> = self
            .clip
            .chunks(AUDIO_CHUNK_BYTES / 2)
            .zip(0u32..)
            .map(|(samples, seq)| {
                let pcm: Vec<i16> = samples.iter().map(|s| to_pcm16(*s)).collect();
                Event::AudioChunk {
                    id,
                    seq,
                    pcm: encode_pcm16(&pcm),
                }
            })
            .collect();
        events.push(Event::AudioEnd {
            id,
            seconds: self.clip.len() as f64 / f64::from(TARGET_RATE),
        });
        events
    }
}

fn to_pcm16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16
}

#[cfg(test)]
#[path = "recording.test.rs"]
mod tests;
