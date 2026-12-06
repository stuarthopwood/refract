use super::*;

const ONE_SECOND: usize = 16_000;

#[test]
fn one_second_of_zeros_trips() {
    let mut detector = SilenceDetector::new();

    assert!(detector.feed(&vec![0.0; ONE_SECOND]));
}

#[test]
fn nine_tenths_of_a_second_of_zeros_then_speech_does_not_trip() {
    let mut detector = SilenceDetector::new();

    assert!(!detector.feed(&vec![0.0; ONE_SECOND * 9 / 10]));
    assert!(!detector.feed(&[0.2, -0.1, 0.05]));
    assert!(!detector.feed(&vec![0.0; ONE_SECOND * 9 / 10]));
}

#[test]
fn a_run_split_across_chunks_still_trips_once() {
    let mut detector = SilenceDetector::new();

    assert!(!detector.feed(&vec![0.0; ONE_SECOND / 2]));
    assert!(detector.feed(&vec![0.0; ONE_SECOND / 2]));
    assert!(!detector.feed(&vec![0.0; ONE_SECOND]));
}

#[test]
fn sound_resets_the_run_so_a_later_silence_trips_again() {
    let mut detector = SilenceDetector::new();
    assert!(detector.feed(&vec![0.0; ONE_SECOND]));

    detector.feed(&[0.3]);

    assert!(!detector.feed(&vec![0.0; ONE_SECOND - 1]));
    assert!(detector.feed(&[0.0]));
}

#[test]
fn quiet_but_nonzero_noise_is_not_silence() {
    let mut detector = SilenceDetector::new();

    assert!(!detector.feed(&vec![1e-6; ONE_SECOND * 3]));
}
