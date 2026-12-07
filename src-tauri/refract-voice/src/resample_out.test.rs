use super::*;

fn tone(rate: u32, seconds: f32) -> Vec<f32> {
    let frames = (rate as f32 * seconds) as usize;
    (0..frames)
        .map(|n| 0.5 * (std::f32::consts::TAU * 440.0 * n as f32 / rate as f32).sin())
        .collect()
}

fn rms(samples: &[f32]) -> f32 {
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn convert(input: &[f32], in_rate: u32, out_rate: u32) -> Vec<f32> {
    let mut resampler = LinearResampler::new(in_rate, out_rate).unwrap();
    let mut out = Vec::new();
    resampler.process(input, &mut out);
    out
}

fn assert_tone_survives(out: &[f32]) {
    let expected = 0.5 / 2f32.sqrt();
    assert!(
        (rms(out) - expected).abs() <= expected * 0.05,
        "rms {} is not within 5% of {expected}",
        rms(out)
    );
}

#[test]
fn doubling_24k_to_48k_keeps_the_length_and_tone_energy() {
    let out = convert(&tone(24_000, 1.0), 24_000, 48_000);

    assert!(out.len().abs_diff(48_000) <= 2, "length {}", out.len());
    assert_tone_survives(&out);
}

#[test]
fn converting_24k_to_44_1k_keeps_the_length_and_tone_energy() {
    let out = convert(&tone(24_000, 1.0), 24_000, 44_100);

    assert!(out.len().abs_diff(44_100) <= 2, "length {}", out.len());
    assert_tone_survives(&out);
}

#[test]
fn empty_input_gives_empty_output() {
    assert!(convert(&[], 24_000, 48_000).is_empty());
}

#[test]
fn chunk_boundaries_do_not_change_the_output() {
    let input = tone(24_000, 0.5);
    let whole = convert(&input, 24_000, 44_100);
    let mut resampler = LinearResampler::new(24_000, 44_100).unwrap();
    let mut pieces = Vec::new();
    for chunk in input.chunks(97) {
        resampler.process(chunk, &mut pieces);
    }

    assert_eq!(pieces, whole);
}

#[test]
fn reset_starts_a_fresh_stream() {
    let input = tone(24_000, 0.1);
    let mut resampler = LinearResampler::new(24_000, 48_000).unwrap();
    let mut first = Vec::new();
    resampler.process(&input, &mut first);
    resampler.reset();
    let mut second = Vec::new();
    resampler.process(&input, &mut second);

    assert_eq!(first, second);
}

#[test]
fn a_zero_rate_is_refused() {
    assert!(LinearResampler::new(0, 48_000).is_none());
    assert!(LinearResampler::new(24_000, 0).is_none());
}
