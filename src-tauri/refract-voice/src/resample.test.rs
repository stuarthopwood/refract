use super::*;

fn tone(rate: u32, channels: u16, seconds: f32) -> Vec<f32> {
    let frames = (rate as f32 * seconds) as usize;
    (0..frames)
        .flat_map(|n| {
            let value = 0.5 * (std::f32::consts::TAU * 440.0 * n as f32 / rate as f32).sin();
            std::iter::repeat_n(value, usize::from(channels))
        })
        .collect()
}

fn rms(samples: &[f32]) -> f32 {
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn assert_within_five_percent(actual: f32, expected: f32) {
    assert!(
        (actual - expected).abs() <= expected * 0.05,
        "rms {actual} is not within 5% of {expected}"
    );
}

#[test]
fn stereo_48k_becomes_mono_16k_with_the_expected_length_and_tone_energy() {
    let input = tone(48_000, 2, 1.0);

    let out = to_mono_16k(&input, 48_000, 2).unwrap();

    assert_eq!(out.len(), 16_000);
    assert_within_five_percent(rms(&out), 0.5 / 2f32.sqrt());
}

#[test]
fn input_at_44_1k_resamples_to_the_matching_length_and_energy() {
    let input = tone(44_100, 1, 1.0);

    let out = to_mono_16k(&input, 44_100, 1).unwrap();

    assert_eq!(out.len(), 16_000);
    assert_within_five_percent(rms(&out), 0.5 / 2f32.sqrt());
}

#[test]
fn a_16k_mono_input_passes_through_unchanged() {
    let input = tone(16_000, 1, 0.25);

    let out = to_mono_16k(&input, 16_000, 1).unwrap();

    assert_eq!(out, input);
}

#[test]
fn a_device_below_16k_is_stretched_to_the_target_rate() {
    let input = tone(8_000, 1, 0.5);

    let out = to_mono_16k(&input, 8_000, 1).unwrap();

    assert_eq!(out.len(), 8_000);
    assert_within_five_percent(rms(&out), 0.5 / 2f32.sqrt());
}

#[test]
fn zero_length_input_returns_empty() {
    assert_eq!(to_mono_16k(&[], 48_000, 2).unwrap(), Vec::<f32>::new());
}

#[test]
fn channels_are_averaged_into_one() {
    let out = to_mono_16k(&[1.0, 0.0, 0.0, 1.0, 0.5, 0.5], 16_000, 2).unwrap();

    assert_eq!(out, vec![0.5, 0.5, 0.5]);
}

#[test]
fn chunk_boundaries_do_not_change_the_output() {
    let input = tone(44_100, 2, 0.5);
    let whole = to_mono_16k(&input, 44_100, 2).unwrap();

    let mut resampler = Resampler::new(44_100, 2).unwrap();
    let mut chunked = Vec::new();
    for chunk in input.chunks(1_001 * 2) {
        resampler.process(chunk, &mut chunked);
    }

    assert_eq!(chunked, whole);
}

#[test]
fn a_zero_rate_or_channel_count_is_refused() {
    assert!(Resampler::new(0, 1).is_none());
    assert!(Resampler::new(48_000, 0).is_none());
}
