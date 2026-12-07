use super::*;

fn wav(tag: u16, channels: u16, rate: u32, bits: u16, extra: &[u8], data: &[u8]) -> Vec<u8> {
    let width = bits / 8;
    let mut fmt = Vec::new();
    fmt.extend(tag.to_le_bytes());
    fmt.extend(channels.to_le_bytes());
    fmt.extend(rate.to_le_bytes());
    fmt.extend((rate * u32::from(width) * u32::from(channels)).to_le_bytes());
    fmt.extend((width * channels).to_le_bytes());
    fmt.extend(bits.to_le_bytes());
    let mut out = b"RIFF\0\0\0\0WAVE".to_vec();
    out.extend(b"fmt ");
    out.extend((fmt.len() as u32).to_le_bytes());
    out.extend(fmt);
    out.extend(extra);
    out.extend(b"data");
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(data);
    out
}

fn pcm16(values: &[i16]) -> Vec<u8> {
    values.iter().flat_map(|v| v.to_le_bytes()).collect()
}

#[test]
fn mono_16_bit_pcm_decodes_to_unit_range() {
    let clip = parse(&wav(1, 1, 24_000, 16, &[], &pcm16(&[0, 16_384, -32_768]))).unwrap();
    assert_eq!(clip.sample_rate, 24_000);
    assert_eq!(clip.samples, vec![0.0, 0.5, -1.0]);
}

#[test]
fn stereo_is_mixed_down_by_averaging_each_frame() {
    let clip = parse(&wav(
        1,
        2,
        16_000,
        16,
        &[],
        &pcm16(&[16_384, -16_384, 32_767, 0]),
    ))
    .unwrap();
    assert_eq!(clip.samples.len(), 2);
    assert_eq!(clip.samples[0], 0.0);
    assert!((clip.samples[1] - 0.5).abs() < 1e-3);
}

#[test]
fn float_and_24_bit_samples_decode() {
    let floats: Vec<u8> = [0.25f32, -0.5]
        .iter()
        .flat_map(|v| v.to_le_bytes())
        .collect();
    let clip = parse(&wav(3, 1, 16_000, 32, &[], &floats)).unwrap();
    assert_eq!(clip.samples, vec![0.25, -0.5]);

    // 0x400000 is half scale; 0xC00000 is minus half scale in 24-bit two's complement.
    let clip = parse(&wav(1, 1, 16_000, 24, &[], &[0, 0, 0x40, 0, 0, 0xC0])).unwrap();
    assert_eq!(clip.samples, vec![0.5, -0.5]);
}

#[test]
fn an_odd_sized_chunk_before_the_data_is_padded_past() {
    // A 3-byte chunk carries one pad byte; reading the next header one byte early would lose `data`.
    let extra = [b"JUNK".as_slice(), &3u32.to_le_bytes(), &[1, 2, 3, 0]].concat();
    let clip = parse(&wav(1, 1, 16_000, 16, &extra, &pcm16(&[8_192]))).unwrap();
    assert_eq!(clip.samples, vec![0.25]);
}

#[test]
fn a_data_size_larger_than_the_file_is_clamped_to_what_exists() {
    let mut bytes = wav(1, 1, 16_000, 16, &[], &pcm16(&[8_192, 8_192]));
    let size_at = bytes.len() - 4 - 4;
    bytes[size_at..size_at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
    let clip = parse(&bytes).unwrap();
    assert_eq!(clip.samples.len(), 2);
}

#[test]
fn a_file_that_is_not_a_wav_or_has_no_audio_is_refused() {
    assert!(parse(b"").is_err());
    assert!(parse(b"ID3\x04 an mp3, not a wav........").is_err());
    let mut no_data = wav(1, 1, 16_000, 16, &[], &[]);
    no_data.truncate(no_data.len() - 8);
    assert_eq!(parse(&no_data), Err("no data chunk"));
}

#[test]
fn a_sample_format_the_reader_does_not_know_is_refused() {
    assert_eq!(
        parse(&wav(1, 1, 16_000, 8, &[], &[1, 2, 3])),
        Err("unsupported sample format")
    );
}
