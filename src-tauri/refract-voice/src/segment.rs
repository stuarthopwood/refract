//! Splits a live recording at pauses so the model can work on finished phrases while the key is
//! still held, and `stop` has only the last phrase left to transcribe. Without it a long
//! dictation costs about half its length in waiting after release, and the whole recording sits in
//! memory for the model to chew through at once.

use crate::resample::TARGET_RATE;

/// Analysis window: 20 ms at 16 kHz.
const FRAME: usize = TARGET_RATE as usize / 50;
/// A window whose RMS is below this is a pause (about -40 dBFS). Above a normal room's noise floor
/// and below soft speech; a room noisier than this never pauses and falls back to `MAX_SEGMENT`.
const SPEECH_RMS: f32 = 0.01;
/// Quiet windows in a row that end a segment: 600 ms, long enough to sit between phrases rather
/// than inside one.
const PAUSE_FRAMES: usize = 30;
/// Windows of speech a segment needs before a pause may end it: 300 ms. A cough or a click ahead of
/// a pause is carried into the next segment instead of being sent to the model alone.
const MIN_SPEECH_FRAMES: usize = 15;
/// Hard cap on one segment: 10 s, which bounds the model's working set to what a 10-second clip
/// needs however long the key is held.
const MAX_SEGMENT: usize = 10 * TARGET_RATE as usize;
/// A forced cut lands on the quietest window within this many of the cap, 3 s, so it falls between
/// words where the speaker allows one.
const CUT_SEARCH_FRAMES: usize = 150;

/// Root mean square of `chunk`; zero for an empty one.
pub fn rms(chunk: &[f32]) -> f32 {
    if chunk.is_empty() {
        return 0.0;
    }
    (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len() as f32).sqrt()
}

/// Accumulates 16 kHz mono audio and hands back closed segments. Every sample fed in comes out in
/// exactly one segment or in the tail, in order, so joining the transcripts loses no audio.
#[derive(Debug, Default)]
pub struct Segmenter {
    /// The open segment's audio, including a partial window at the end.
    samples: Vec<f32>,
    /// RMS of each complete window in `samples`.
    levels: Vec<f32>,
    /// Windows in `levels` at or above `SPEECH_RMS`.
    speech_frames: usize,
    /// Quiet windows at the end of `levels`.
    quiet_run: usize,
    /// Segments handed out so far.
    closed: usize,
}

impl Segmenter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds `chunk` and returns the segments it closed, oldest first. Chunk boundaries do not
    /// matter: any split of the same audio yields the same segments.
    pub fn feed(&mut self, chunk: &[f32]) -> Vec<Vec<f32>> {
        self.samples.extend_from_slice(chunk);
        let mut closed = Vec::new();
        while self.samples.len() >= (self.levels.len() + 1) * FRAME {
            let start = self.levels.len() * FRAME;
            let level = rms(&self.samples[start..start + FRAME]);
            self.levels.push(level);
            if level < SPEECH_RMS {
                self.quiet_run += 1;
            } else {
                self.quiet_run = 0;
                self.speech_frames += 1;
            }
            let paused = self.quiet_run >= PAUSE_FRAMES && self.speech_frames >= MIN_SPEECH_FRAMES;
            if paused {
                closed.push(self.split_after(self.levels.len()));
            } else if self.levels.len() * FRAME >= MAX_SEGMENT {
                closed.push(self.split_after(self.quietest_cut()));
            }
        }
        closed
    }

    /// What is left when recording stops. Empty when the remainder is nothing but quiet after at
    /// least one segment went out, since transcribing it would only add waiting; a recording that
    /// never paused returns everything, quiet or not.
    pub fn finish(self) -> Vec<f32> {
        if self.closed > 0 && self.speech_frames == 0 {
            return Vec::new();
        }
        self.samples
    }

    /// Windows to keep in a forced cut: up to and including the last of the quietest windows in
    /// the closing stretch.
    fn quietest_cut(&self) -> usize {
        let from = self.levels.len().saturating_sub(CUT_SEARCH_FRAMES);
        let mut best = self.levels.len() - 1;
        for (i, level) in self.levels.iter().enumerate().skip(from) {
            if *level <= self.levels[best] {
                best = i;
            }
        }
        best + 1
    }

    /// Closes the segment made of the first `frames` windows and keeps the rest open.
    fn split_after(&mut self, frames: usize) -> Vec<f32> {
        let rest = self.samples.split_off(frames * FRAME);
        let segment = std::mem::replace(&mut self.samples, rest);
        self.levels.drain(..frames);
        self.speech_frames = self.levels.iter().filter(|l| **l >= SPEECH_RMS).count();
        self.quiet_run = self
            .levels
            .iter()
            .rev()
            .take_while(|l| **l < SPEECH_RMS)
            .count();
        self.closed += 1;
        segment
    }
}

#[cfg(test)]
#[path = "segment.test.rs"]
mod tests;
