use std::thread;
use std::time::{Duration, Instant};

use super::*;

const RATE: u32 = 24_000;
const FIVE_SECONDS: usize = RATE as usize * 5;

fn ring() -> Arc<Ring> {
    Arc::new(Ring::new(RATE, RATE).unwrap())
}

fn until(mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !done() {
        assert!(Instant::now() < deadline, "condition never became true");
        thread::sleep(Duration::from_millis(1));
    }
}

#[test]
fn an_empty_buffer_plays_silence_instead_of_panicking() {
    let ring = ring();
    let mut out = Vec::new();

    let real = ring.take(&mut out, 8);

    assert_eq!(real, 0);
    assert_eq!(out, vec![0.0; 8]);
}

#[test]
fn an_under_run_pads_the_tail_with_silence() {
    let ring = ring();
    ring.push(&[0.1, 0.2, 0.3, 0.4]).unwrap();
    let mut out = Vec::new();

    // The resampler holds the last sample back until its successor arrives.
    let real = ring.take(&mut out, 5);

    assert_eq!(real, 3);
    assert_eq!(out, vec![0.1, 0.2, 0.3, 0.0, 0.0]);
}

#[test]
fn clearing_after_pushing_five_seconds_leaves_the_buffer_empty() {
    let ring = ring();
    let pusher = {
        let ring = Arc::clone(&ring);
        thread::spawn(move || ring.push(&vec![0.25; FIVE_SECONDS]))
    };
    until(|| ring.len() == ring.capacity);

    ring.clear();

    assert!(pusher.join().unwrap().is_ok());
    assert_eq!(ring.len(), 0);
}

#[test]
fn a_push_larger_than_the_buffer_waits_for_the_device_and_delivers_everything() {
    let ring = ring();
    let input: Vec<f32> = (0..ring.capacity * 3).map(|n| n as f32).collect();
    let pusher = {
        let ring = Arc::clone(&ring);
        let input = input.clone();
        thread::spawn(move || ring.push(&input))
    };
    let mut played = Vec::new();
    let mut out = Vec::new();

    while !pusher.is_finished() || ring.len() > 0 {
        let real = ring.take(&mut out, 100);
        played.extend_from_slice(&out[..real]);
        thread::sleep(Duration::from_millis(1));
    }

    assert!(pusher.join().unwrap().is_ok());
    assert_eq!(played, input[..input.len() - 1]);
}

#[test]
fn the_buffer_never_holds_more_than_two_hundred_milliseconds() {
    let ring = Arc::new(Ring::new(RATE, 48_000).unwrap());
    let pusher = {
        let ring = Arc::clone(&ring);
        thread::spawn(move || ring.push(&vec![0.5; FIVE_SECONDS]))
    };
    until(|| ring.len() == ring.capacity);

    assert_eq!(ring.capacity, 9_600);
    ring.clear();
    pusher.join().unwrap().unwrap();
}

#[test]
fn drain_returns_once_the_device_has_taken_everything() {
    let ring = ring();
    ring.push(&[0.5; 100]).unwrap();
    let drainer = {
        let ring = Arc::clone(&ring);
        thread::spawn(move || ring.drain())
    };
    let mut out = Vec::new();

    while !drainer.is_finished() {
        ring.take(&mut out, 50);
        thread::sleep(Duration::from_millis(1));
    }

    drainer.join().unwrap();
    assert_eq!(ring.len(), 0);
}

#[test]
fn drain_returns_when_playback_is_cleared() {
    let ring = ring();
    ring.push(&[0.5; 100]).unwrap();
    let drainer = {
        let ring = Arc::clone(&ring);
        thread::spawn(move || ring.drain())
    };

    ring.clear();

    drainer.join().unwrap();
}

#[test]
fn a_lost_device_fails_a_blocked_push() {
    let ring = ring();
    let pusher = {
        let ring = Arc::clone(&ring);
        thread::spawn(move || ring.push(&vec![0.5; FIVE_SECONDS]))
    };
    until(|| ring.len() == ring.capacity);

    ring.fail();

    let error = pusher.join().unwrap().unwrap_err();
    assert_eq!(error.code, ErrorCode::AudioOutputUnavailable);
}

#[test]
fn an_unusable_model_rate_fails_to_open_as_audio_output_unavailable() {
    let output = CpalOutput::new();

    let error = output.open(0).unwrap_err();

    assert_eq!(error.code, ErrorCode::AudioOutputUnavailable);
}

#[test]
fn pushing_before_the_device_is_open_fails_as_audio_output_unavailable() {
    let output = CpalOutput::new();

    let error = output.push(&[0.1]).unwrap_err();

    assert_eq!(error.code, ErrorCode::AudioOutputUnavailable);
    output.clear();
    output.drain();
}

#[test]
fn a_device_open_failure_maps_to_audio_output_unavailable() {
    let error = output_error(
        "cannot open the speaker",
        &cpal::Error::new(cpal::ErrorKind::PermissionDenied),
    );

    assert_eq!(error.code, ErrorCode::AudioOutputUnavailable);
    assert!(error.message.starts_with("cannot open the speaker"));
}
