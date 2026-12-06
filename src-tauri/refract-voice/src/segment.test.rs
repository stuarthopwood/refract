use super::*;

const RATE: usize = TARGET_RATE as usize;

fn speech(ms: usize) -> Vec<f32> {
    vec![0.2; RATE * ms / 1000]
}

fn pause(ms: usize) -> Vec<f32> {
    vec![0.0; RATE * ms / 1000]
}

fn audio(parts: &[Vec<f32>]) -> Vec<f32> {
    parts.concat()
}

/// Feeds `samples` in `chunk`-sized pieces; returns the closed segments and the tail.
fn run(samples: &[f32], chunk: usize) -> (Vec<Vec<f32>>, Vec<f32>) {
    let mut segmenter = Segmenter::new();
    let mut segments = Vec::new();
    for piece in samples.chunks(chunk) {
        segments.extend(segmenter.feed(piece));
    }
    (segments, segmenter.finish())
}

fn total(segments: &[Vec<f32>], tail: &[f32]) -> usize {
    segments.iter().map(Vec::len).sum::<usize>() + tail.len()
}

#[test]
fn a_pause_closes_the_first_phrase_and_leaves_the_second_as_the_tail() {
    let input = audio(&[speech(1000), pause(1000), speech(1000)]);

    let (segments, tail) = run(&input, 1600);

    assert_eq!(segments.len(), 1, "the pause closes the first phrase");
    assert_eq!(
        segments[0].len(),
        RATE * 1600 / 1000,
        "speech and 600 ms of pause"
    );
    assert!(
        tail.iter().any(|s| *s != 0.0),
        "the second phrase is the tail"
    );
    assert_eq!(total(&segments, &tail), input.len(), "no audio is lost");
}

#[test]
fn speech_without_a_pause_is_one_segment() {
    let input = speech(3000);

    let (segments, tail) = run(&input, 1600);

    assert!(segments.is_empty());
    assert_eq!(tail, input);
}

#[test]
fn a_pause_shorter_than_600_ms_does_not_split() {
    let input = audio(&[speech(1000), pause(580), speech(1000)]);

    let (segments, tail) = run(&input, 1600);

    assert!(segments.is_empty());
    assert_eq!(tail.len(), input.len());
}

#[test]
fn a_blip_shorter_than_300_ms_is_carried_into_the_next_segment() {
    let input = audio(&[speech(200), pause(1000), speech(1000), pause(1000)]);

    let (segments, tail) = run(&input, 1600);

    assert_eq!(segments.len(), 1);
    assert_eq!(
        segments[0].len(),
        RATE * 2800 / 1000,
        "the blip stays with the phrase that follows it"
    );
    assert!(tail.is_empty(), "only quiet is left after the last pause");
}

#[test]
fn chunk_boundaries_do_not_change_the_segments() {
    let input = audio(&[
        speech(900),
        pause(800),
        speech(1100),
        pause(700),
        speech(500),
    ]);

    let whole = run(&input, input.len());

    for chunk in [1, 7, 319, 321, 4000] {
        assert_eq!(run(&input, chunk), whole, "chunk size {chunk}");
    }
}

#[test]
fn a_quiet_tail_after_a_segment_is_not_sent() {
    let input = audio(&[speech(1000), pause(2000)]);

    let (segments, tail) = run(&input, 1600);

    assert_eq!(segments.len(), 1);
    assert!(tail.is_empty());
}

#[test]
fn a_recording_that_never_pauses_keeps_all_of_it_even_when_quiet() {
    let input = pause(1000);

    let (segments, tail) = run(&input, 1600);

    assert!(segments.is_empty());
    assert_eq!(tail, input);
}

#[test]
fn nonstop_speech_is_cut_at_ten_seconds_on_the_quietest_window() {
    // A 100 ms dip, too short to be a pause, 8.5 s in.
    let input = audio(&[speech(8500), pause(100), speech(16_400)]);

    let (segments, tail) = run(&input, 1600);

    assert_eq!(segments.len(), 2);
    assert_eq!(
        segments[0].len(),
        RATE * 8600 / 1000,
        "the first cut lands after the dip"
    );
    assert!(segments.iter().all(|s| s.len() <= MAX_SEGMENT));
    assert!(tail.len() <= MAX_SEGMENT);
    assert_eq!(total(&segments, &tail), input.len());
}

#[test]
fn rms_of_a_constant_signal_is_its_level_and_of_nothing_is_zero() {
    assert!((rms(&[0.5; 64]) - 0.5).abs() < 1e-6);
    assert_eq!(rms(&[]), 0.0);
}
