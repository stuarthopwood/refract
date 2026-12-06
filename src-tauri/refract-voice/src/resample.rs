//! Converts captured audio of any rate and channel count to the 16 kHz mono `f32` the recogniser
//! expects, one callback-sized chunk at a time.

/// Sample rate the recogniser requires.
pub const TARGET_RATE: u32 = 16_000;

/// Streaming area-average resampler. Each output sample is the mean of the input over its
/// `1 / 16000` s slot, weighted by overlap, so downsampling is low-passed (limits aliasing) and
/// the integer bookkeeping never drifts however many chunks arrive.
pub struct Resampler {
    in_rate: u64,
    channels: usize,
    /// Weighted sum of the slot being filled, in units of sample-value x ticks.
    sum: f64,
    /// Ticks of the current slot already covered; a slot is `in_rate` ticks wide and one input
    /// frame is `TARGET_RATE` ticks wide, which makes every boundary an exact integer.
    filled: u64,
}

impl Resampler {
    /// `None` when `in_rate` or `channels` is zero, which no device reports for a usable stream.
    pub fn new(in_rate: u32, channels: u16) -> Option<Self> {
        if in_rate == 0 || channels == 0 {
            return None;
        }
        Some(Self {
            in_rate: u64::from(in_rate),
            channels: usize::from(channels),
            sum: 0.0,
            filled: 0,
        })
    }

    /// Appends the 16 kHz mono form of `interleaved` to `out`. A trailing partial frame is
    /// dropped; devices deliver whole frames.
    pub fn process(&mut self, interleaved: &[f32], out: &mut Vec<f32>) {
        let scale = self.channels as f32;
        for frame in interleaved.chunks_exact(self.channels) {
            let mono = frame.iter().sum::<f32>() / scale;
            self.push_frame(f64::from(mono), out);
        }
    }

    fn push_frame(&mut self, value: f64, out: &mut Vec<f32>) {
        let mut remaining = u64::from(TARGET_RATE);
        while remaining > 0 {
            let take = remaining.min(self.in_rate - self.filled);
            self.sum += value * take as f64;
            self.filled += take;
            remaining -= take;
            if self.filled == self.in_rate {
                out.push((self.sum / self.in_rate as f64) as f32);
                self.sum = 0.0;
                self.filled = 0;
            }
        }
    }
}

/// One-shot conversion of a whole buffer; `None` for a zero rate or channel count.
pub fn to_mono_16k(interleaved: &[f32], in_rate: u32, channels: u16) -> Option<Vec<f32>> {
    let mut resampler = Resampler::new(in_rate, channels)?;
    let mut out = Vec::with_capacity(
        interleaved.len() / usize::from(channels) * TARGET_RATE as usize / in_rate as usize + 1,
    );
    resampler.process(interleaved, &mut out);
    Some(out)
}

#[cfg(test)]
#[path = "resample.test.rs"]
mod tests;
