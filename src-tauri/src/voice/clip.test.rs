use std::io::Cursor;

use super::*;

/// A 16-bit mono WAV of `seconds` of silence at 8 kHz, with `extra` chunks before the data.
fn wav(seconds: f64, extra: &[u8]) -> Vec<u8> {
    let data_len = (seconds * 16_000.0) as u32;
    wav_with_data(data_len, &vec![0u8; data_len as usize], extra)
}

fn wav_with_data(claimed: u32, data: &[u8], extra: &[u8]) -> Vec<u8> {
    let mut bytes = b"RIFF".to_vec();
    bytes.extend_from_slice(&(36 + extra.len() as u32 + data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&FORMAT_PCM.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&8_000u32.to_le_bytes());
    bytes.extend_from_slice(&16_000u32.to_le_bytes());
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(extra);
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&claimed.to_le_bytes());
    bytes.extend_from_slice(data);
    bytes
}

fn duration(bytes: &[u8]) -> Result<u64, ClipReason> {
    wav_duration_ms(&mut Cursor::new(bytes), bytes.len() as u64)
}

fn write(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let path = dir.join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn stored(data_dir: &Path) -> Vec<u8> {
    fs::read(reference_clip_path(data_dir)).unwrap()
}

#[test]
fn a_two_second_wav_is_accepted_and_copied() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = wav(2.0, &[]);
    let source = write(dir.path(), "me.wav", &bytes);
    assert_eq!(install(&source, dir.path()).unwrap(), "me.wav");
    assert_eq!(stored(dir.path()), bytes);
    assert!(!staging_path(&reference_clip_path(dir.path())).exists());
}

#[test]
fn a_copy_is_cut_off_and_refused_past_the_cap() {
    let dir = tempfile::tempdir().unwrap();
    let staging = dir.path().join("clip.tmp");
    assert!(copy_capped(Cursor::new(vec![1u8; 8]), &staging, 8).unwrap());
    assert_eq!(fs::read(&staging).unwrap().len(), 8);
    assert!(!copy_capped(Cursor::new(vec![1u8; 100]), &staging, 8).unwrap());
    assert_eq!(fs::read(&staging).unwrap().len(), 9);
}

#[test]
fn the_length_comes_from_the_data_chunk_even_after_other_chunks() {
    let mut list = b"LIST".to_vec();
    list.extend_from_slice(&3u32.to_le_bytes());
    list.extend_from_slice(b"abc\0"); // odd size, padded to even
    assert_eq!(duration(&wav(2.0, &list)), Ok(2_000));
}

#[test]
fn float_and_24_bit_formats_are_accepted_and_8_bit_and_64_bit_float_are_not() {
    for (tag, bits, ok) in [
        (FORMAT_FLOAT, 32u16, true),
        (FORMAT_FLOAT, 64, false),
        (FORMAT_PCM, 24, true),
        (FORMAT_PCM, 8, false),
    ] {
        let mut bytes = wav(2.0, &[]);
        bytes[20..22].copy_from_slice(&tag.to_le_bytes());
        bytes[34..36].copy_from_slice(&bits.to_le_bytes());
        // block_align must still cover one sample per channel.
        bytes[32..34].copy_from_slice(&(bits / 8).max(1).to_le_bytes());
        let result = duration(&bytes);
        assert_eq!(result.is_ok(), ok, "tag {tag} bits {bits}: {result:?}");
        if !ok {
            assert_eq!(result, Err(ClipReason::UnsupportedFormat));
        }
    }
}

#[test]
fn every_refusal_has_its_own_reason_and_keeps_the_previous_clip() {
    let dir = tempfile::tempdir().unwrap();
    let good = wav(2.0, &[]);
    install(&write(dir.path(), "good.wav", &good), dir.path()).unwrap();

    let mut not_wav = wav(2.0, &[]);
    not_wav[..4].copy_from_slice(b"OggS");
    let cases: Vec<(&str, Vec<u8>, ClipReason)> = vec![
        ("short.wav", wav(0.5, &[]), ClipReason::TooShort),
        (
            "big.wav",
            vec![0u8; MAX_CLIP_BYTES as usize + 1],
            ClipReason::TooLarge,
        ),
        ("fake.wav", not_wav, ClipReason::NotWav),
        ("cut.wav", good[..20].to_vec(), ClipReason::Truncated),
        ("empty.wav", wav_with_data(0, &[], &[]), ClipReason::Empty),
    ];
    let mut messages = Vec::new();
    for (name, bytes, reason) in cases {
        let source = write(dir.path(), name, &bytes);
        assert_eq!(validate(&source), Err(reason), "{name}");
        let error = install(&source, dir.path()).unwrap_err();
        assert_eq!(error.code(), "clip_invalid", "{name}");
        messages.push(error.to_string());
        assert_eq!(stored(dir.path()), good, "{name} replaced the clip");
    }
    messages.sort();
    messages.dedup();
    assert_eq!(messages.len(), 5, "each reason reads differently");
}

#[test]
fn a_data_chunk_that_claims_more_than_the_file_holds_counts_what_is_there() {
    let bytes = wav_with_data(1_000_000, &vec![0u8; 8_000], &[]);
    assert_eq!(duration(&bytes), Ok(500));
}

#[test]
fn picking_a_second_clip_replaces_the_first() {
    let dir = tempfile::tempdir().unwrap();
    let first = wav(1.5, &[]);
    let second = wav(3.0, &[]);
    install(&write(dir.path(), "a.wav", &first), dir.path()).unwrap();
    let name = install(&write(dir.path(), "b.wav", &second), dir.path()).unwrap();
    assert_eq!(name, "b.wav");
    assert_eq!(stored(dir.path()), second);
}

#[test]
fn removal_deletes_only_the_stored_clip() {
    let dir = tempfile::tempdir().unwrap();
    install(&write(dir.path(), "a.wav", &wav(2.0, &[])), dir.path()).unwrap();
    let neighbour = reference_dir(dir.path()).join("notes.txt");
    fs::write(&neighbour, "keep").unwrap();
    remove(dir.path()).unwrap();
    assert!(!reference_clip_path(dir.path()).exists());
    assert!(neighbour.exists());
    remove(dir.path()).unwrap();
}

#[test]
fn the_stored_name_is_the_file_name_without_its_directory() {
    let dir = tempfile::tempdir().unwrap();
    let nested = dir.path().join("Users").join("someone").join("Voice Memos");
    fs::create_dir_all(&nested).unwrap();
    let source = write(&nested, "my voice.wav", &wav(2.0, &[]));
    let name = install(&source, dir.path()).unwrap();
    assert_eq!(name, "my voice.wav");
    let shown = info(dir.path(), Some(&name)).unwrap();
    assert_eq!(shown.name, "my voice.wav");
    assert_eq!(shown.bytes, wav(2.0, &[]).len() as u64);
}

#[test]
fn info_is_none_without_a_setting_or_without_the_copy() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(info(dir.path(), Some("a.wav")), None);
    install(&write(dir.path(), "a.wav", &wav(2.0, &[])), dir.path()).unwrap();
    assert_eq!(info(dir.path(), None), None);
    assert!(info(dir.path(), Some("a.wav")).is_some());
}
