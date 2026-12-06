//! Converts synthesised speech from the model's rate to the playback device's rate, one chunk at
//! a time. Speech is band-limited well below both rates, so linear interpolation is enough here
//! (the capture side, which downsamples, needs the low-pass in `resample`).

/// Streaming linear resampler. Positions are exact integers (input sample `j` sits at
/// `j * out_rate`, output sample `n` at `n * in_rate`), so the output never drifts however many
/// chunks arrive.
pub struct LinearResampler {
    in_rate: u64,
    out_rate: u64,
    /// Input samples seen since the last reset.
    consumed: u64,
    /// Output samples produced since the last reset.
    emitted: u64,
    prev: f32,
}

impl LinearResampler {
    /// `None` when either rate is zero, which no model or device reports.
    pub fn new(in_rate: u32, out_rate: u32) -> Option<Self> {
        if in_rate == 0 || out_rate == 0 {
            return None;
        }
        Some(Self {
            in_rate: u64::from(in_rate),
            out_rate: u64::from(out_rate),
            consumed: 0,
            emitted: 0,
            prev: 0.0,
        })
    }

    /// Forgets the stream position, so the next chunk starts a fresh stream.
    pub fn reset(&mut self) {
        self.consumed = 0;
        self.emitted = 0;
        self.prev = 0.0;
    }

    /// Appends the converted form of `input` to `out`. The last input sample is held back until
    /// the next chunk supplies its successor to interpolate towards.
    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        for &sample in input {
            if self.consumed == 0 {
                self.prev = sample;
                self.consumed = 1;
                continue;
            }
            let start = (self.consumed - 1) * self.out_rate;
            let end = self.consumed * self.out_rate;
            loop {
                let position = self.emitted * self.in_rate;
                if position >= end {
                    break;
                }
                let fraction = (position - start) as f32 / self.out_rate as f32;
                out.push(self.prev + (sample - self.prev) * fraction);
                self.emitted += 1;
            }
            self.prev = sample;
            self.consumed += 1;
        }
    }
}

#[cfg(test)]
#[path = "resample_out.test.rs"]
mod tests;
