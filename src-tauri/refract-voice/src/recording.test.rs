use super::*;
use crate::protocol::decode_pcm16;

const RATE: usize = TARGET_RATE as usize;

fn chunks_of(events: &[Event]) -> Vec<(u32, Vec<i16>)> {
    events
        .iter()
        .filter_map(|event| match event {
            Event::AudioChunk { seq, pcm, .. } => Some((*seq, decode_pcm16(pcm).unwrap())),
            _ => None,
        })
        .collect()
}

#[test]
fn an_audio_take_stops_keeping_samples_after_the_cap() {
    let mut recording = Recording::new(1, CaptureMode::Audio);
    let second = vec![0.5; RATE];
    for _ in 0..MAX_CLIP_SECONDS + 5 {
        let (_, phrases) = recording.absorb(&second);
        assert!(phrases.is_empty(), "an audio take never closes a phrase");
    }

    let events = recording.clip_events(9);

    let kept: usize = chunks_of(&events).iter().map(|(_, pcm)| pcm.len()).sum();
    assert_eq!(kept, MAX_CLIP_SECONDS * RATE);
    assert_eq!(
        events.last(),
        Some(&Event::AudioEnd {
            id: 9,
            seconds: MAX_CLIP_SECONDS as f64
        })
    );
    assert_eq!(
        recording.total_samples,
        (MAX_CLIP_SECONDS + 5) * RATE,
        "the cap bounds the clip, not the count of what the microphone delivered"
    );
}

#[test]
fn clip_chunks_are_ordered_bounded_and_rejoin_to_the_clip() {
    let mut recording = Recording::new(1, CaptureMode::Audio);
    let samples: Vec<f32> = (0..30_000)
        .map(|i| (i % 100) as f32 / 100.0 - 0.5)
        .collect();
    recording.absorb(&samples);

    let chunks = chunks_of(&recording.clip_events(4));

    assert_eq!(
        chunks.iter().map(|(seq, _)| *seq).collect::<Vec<_>>(),
        [0, 1, 2]
    );
    assert!(chunks
        .iter()
        .all(|(_, pcm)| pcm.len() * 2 <= AUDIO_CHUNK_BYTES));
    let rejoined: Vec<i16> = chunks.into_iter().flat_map(|(_, pcm)| pcm).collect();
    let expected: Vec<i16> = samples.iter().map(|s| to_pcm16(*s)).collect();
    assert_eq!(rejoined, expected);
}

#[test]
fn pcm16_conversion_clamps_and_keeps_full_scale() {
    assert_eq!(to_pcm16(1.0), i16::MAX);
    assert_eq!(to_pcm16(-1.0), -i16::MAX);
    assert_eq!(to_pcm16(3.0), i16::MAX);
    assert_eq!(to_pcm16(0.0), 0);
}
