use super::*;

fn pcm(samples: usize) -> Vec<u8> {
    (0..samples)
        .flat_map(|n| (n as i16).to_le_bytes())
        .collect()
}

#[test]
fn wav_encode_then_decode_round_trips() {
    let data = pcm(480);
    let wav = encode_wav(24_000, &data);
    assert_eq!(&wav[0..4], b"RIFF");
    assert_eq!(wav.len(), 44 + data.len());
    let clip = decode_audio("audio/wav", &wav).unwrap();
    assert_eq!(clip.sample_rate, 24_000);
    assert_eq!(clip.pcm, data);
    assert!((clip.seconds() - 0.02).abs() < 1e-9);
}

#[test]
fn l16_takes_its_rate_from_the_mime_type_or_defaults_to_24k() {
    let data = pcm(100);
    let clip = decode_audio("audio/L16;codec=pcm;rate=16000", &data).unwrap();
    assert_eq!(clip.sample_rate, 16_000);
    assert_eq!(
        decode_audio("audio/l16", &data).unwrap().sample_rate,
        24_000
    );
}

#[test]
fn other_mime_types_and_a_bad_rate_are_unreadable() {
    let data = pcm(10);
    for mime in [
        "audio/mpeg",
        "audio/mulaw",
        "text/plain",
        "",
        "audio/L16;rate=abc",
    ] {
        assert_eq!(
            decode_audio(mime, &data).unwrap_err(),
            GeminiError::UnreadableAudio,
            "{mime}"
        );
    }
}

#[test]
fn a_truncated_or_malformed_wav_is_unreadable() {
    let wav = encode_wav(24_000, &pcm(100));
    for bad in [
        &wav[..wav.len() - 10],
        &wav[..30],
        &wav[..4],
        b"not a wav file",
    ] {
        assert_eq!(
            decode_audio("audio/wav", bad).unwrap_err(),
            GeminiError::UnreadableAudio
        );
    }
}

#[test]
fn zero_or_multiple_channels_and_other_bit_depths_are_unreadable() {
    for (channels_at, value) in [(22usize, 0u8), (22, 2)] {
        let mut wav = encode_wav(24_000, &pcm(10));
        wav[channels_at] = value;
        assert_eq!(
            decode_audio("audio/wav", &wav).unwrap_err(),
            GeminiError::UnreadableAudio
        );
    }
    let mut eight_bit = encode_wav(24_000, &pcm(10));
    eight_bit[34] = 8;
    assert_eq!(
        decode_audio("audio/wav", &eight_bit).unwrap_err(),
        GeminiError::UnreadableAudio
    );
}

#[test]
fn audio_over_sixty_seconds_or_the_byte_cap_is_too_large() {
    let sixty_one_seconds = pcm(61 * 8_000);
    assert_eq!(
        decode_audio("audio/L16;rate=8000", &sixty_one_seconds).unwrap_err(),
        GeminiError::AudioTooLarge
    );
    let exactly_sixty = pcm(60 * 8_000);
    assert!(decode_audio("audio/L16;rate=8000", &exactly_sixty).is_ok());
    let huge = vec![0u8; MAX_DECODED_BYTES + 2];
    assert_eq!(
        decode_audio("audio/L16", &huge).unwrap_err(),
        GeminiError::AudioTooLarge
    );
}

#[test]
fn empty_odd_length_and_zero_rate_audio_is_unreadable() {
    assert_eq!(
        decode_audio("audio/L16", &[]).unwrap_err(),
        GeminiError::UnreadableAudio
    );
    assert_eq!(
        decode_audio("audio/L16", &[1, 2, 3]).unwrap_err(),
        GeminiError::UnreadableAudio
    );
    assert_eq!(
        decode_audio("audio/L16;rate=0", &pcm(4)).unwrap_err(),
        GeminiError::UnreadableAudio
    );
}

#[test]
fn a_sample_rate_outside_8_to_96_khz_is_unreadable_in_l16_and_wav_headers() {
    for rate in [7_999, 96_001, 1, 4_000_000_000u32] {
        assert_eq!(
            decode_audio(&format!("audio/L16;rate={rate}"), &pcm(4)).unwrap_err(),
            GeminiError::UnreadableAudio,
            "{rate}"
        );
        assert_eq!(
            decode_audio("audio/wav", &encode_wav(rate, &pcm(4))).unwrap_err(),
            GeminiError::UnreadableAudio,
            "{rate}"
        );
    }
    for rate in [8_000, 96_000] {
        assert_eq!(
            decode_audio(&format!("audio/L16;rate={rate}"), &pcm(4))
                .unwrap()
                .sample_rate,
            rate
        );
        assert_eq!(
            decode_audio("audio/wav", &encode_wav(rate, &pcm(4)))
                .unwrap()
                .sample_rate,
            rate
        );
    }
}
