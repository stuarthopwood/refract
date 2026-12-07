use std::fs;
use std::mem::{offset_of, size_of};
use std::path::PathBuf;

use tempfile::tempdir;

use super::*;

fn synth_without_dll() -> SherpaPocketTts {
    SherpaPocketTts::new(PathBuf::from("no-such-dir").join(SHERPA_DLL_NAME))
}

/// A model folder whose one file matches a one-entry manifest, so tests need no 200 MB of weights.
fn tiny_model(dir: &Path) -> SherpaPocketTts {
    fs::write(dir.join("a.bin"), b"four").unwrap();
    let mut tts = synth_without_dll();
    tts.files = vec![ModelFile {
        name: "a.bin",
        bytes: 4,
    }];
    tts
}

fn wav_bytes(rate: u32, samples: &[i16]) -> Vec<u8> {
    let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
    let mut out = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(rate.to_le_bytes());
    out.extend((rate * 2).to_le_bytes());
    out.extend(2u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(data);
    out
}

fn write_clip(path: &Path, rate: u32, seconds: f32) {
    let samples: Vec<i16> = (0..(rate as f32 * seconds) as usize)
        .map(|i| ((i as f32 * 0.05).sin() * 8_000.0) as i16)
        .collect();
    fs::write(path, wav_bytes(rate, &samples)).unwrap();
}

#[test]
fn missing_model_folder_is_tts_model_missing() {
    let dir = tempdir().unwrap();
    let mut tts = synth_without_dll();
    let err = tts
        .load(&dir.path().join("absent"), &dir.path().join("c.wav"), 2)
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::TtsModelMissing);
}

#[test]
fn empty_model_folder_is_tts_model_missing() {
    let dir = tempdir().unwrap();
    let mut tts = synth_without_dll();
    let err = tts
        .load(dir.path(), &dir.path().join("c.wav"), 2)
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::TtsModelMissing);
}

#[test]
fn a_wrong_size_model_file_is_tts_model_corrupt() {
    let dir = tempdir().unwrap();
    let mut tts = tiny_model(dir.path());
    fs::write(dir.path().join("a.bin"), b"too long").unwrap();
    let err = tts
        .load(dir.path(), &dir.path().join("c.wav"), 2)
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::TtsModelCorrupt);
}

#[test]
fn a_missing_clip_is_clip_missing() {
    let dir = tempdir().unwrap();
    let mut tts = tiny_model(dir.path());
    let err = tts
        .load(dir.path(), &dir.path().join("gone.wav"), 2)
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::ClipMissing);
}

#[test]
fn a_zero_byte_sub_second_or_non_wav_clip_is_clip_invalid() {
    let dir = tempdir().unwrap();
    let mut tts = tiny_model(dir.path());
    let clip = dir.path().join("c.wav");

    fs::write(&clip, b"").unwrap();
    assert_eq!(
        tts.load(dir.path(), &clip, 2).unwrap_err().code,
        ErrorCode::ClipInvalid
    );

    write_clip(&clip, 24_000, 0.5);
    assert_eq!(
        tts.load(dir.path(), &clip, 2).unwrap_err().code,
        ErrorCode::ClipInvalid
    );

    fs::write(&clip, b"ID3 this is an mp3 renamed to wav").unwrap();
    assert_eq!(
        tts.load(dir.path(), &clip, 2).unwrap_err().code,
        ErrorCode::ClipInvalid
    );
}

#[test]
fn a_missing_dll_is_internal_once_model_and_clip_are_fine() {
    let dir = tempdir().unwrap();
    let mut tts = tiny_model(dir.path());
    let clip = dir.path().join("c.wav");
    write_clip(&clip, 24_000, 1.5);
    let err = tts.load(dir.path(), &clip, 2).unwrap_err();
    assert_eq!(err.code, ErrorCode::Internal);
}

#[test]
fn a_clip_longer_than_ten_seconds_is_cut_to_ten() {
    let dir = tempdir().unwrap();
    let clip = dir.path().join("c.wav");
    write_clip(&clip, 16_000, 12.0);
    assert_eq!(read_clip(&clip).unwrap().samples.len(), 160_000);
}

#[test]
fn speaking_before_loading_is_internal_and_calls_nothing() {
    let mut tts = synth_without_dll();
    let mut called = false;
    let err = tts
        .speak("hello", &mut |_| {
            called = true;
            true
        })
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Internal);
    assert!(!called);
}

#[test]
fn mirrored_c_structs_keep_the_v2_0_3_layout() {
    assert_eq!(size_of::<PocketConfig>(), 64);
    assert_eq!(size_of::<TtsModelConfig>(), 424);
    assert_eq!(size_of::<TtsConfig>(), 456);
    assert_eq!(size_of::<GenerationConfig>(), 104);
    assert_eq!(size_of::<GeneratedAudio>(), 16);

    assert_eq!(offset_of!(TtsModelConfig, num_threads), 56);
    assert_eq!(offset_of!(TtsModelConfig, provider), 64);
    assert_eq!(offset_of!(TtsModelConfig, pocket), 304);
    assert_eq!(offset_of!(TtsConfig, max_num_sentences), 432);
    assert_eq!(offset_of!(TtsConfig, silence_scale), 448);

    assert_eq!(offset_of!(GenerationConfig, reference_audio), 16);
    assert_eq!(offset_of!(GenerationConfig, reference_text), 32);
    assert_eq!(offset_of!(GenerationConfig, num_steps), 40);
    assert_eq!(offset_of!(GenerationConfig, extra), 48);
    assert_eq!(offset_of!(GenerationConfig, tokens_num_sentences), 96);
}

#[test]
fn the_model_manifest_names_every_file_the_loader_opens() {
    let names: Vec<&str> = TTS_MODEL_FILES.iter().map(|f| f.name).collect();
    for needed in [
        LM_FLOW,
        LM_MAIN,
        ENCODER,
        DECODER,
        TEXT_CONDITIONER,
        VOCAB,
        TOKEN_SCORES,
    ] {
        assert!(names.contains(&needed), "{needed} is not in the manifest");
    }
}

/// Needs the real PocketTTS files and the 2.0.3 DLL, so it only runs on request:
/// `REFRACT_TTS_MODEL_DIR=... REFRACT_SHERPA_DLL=... cargo test -p refract-voice -- --ignored`.
#[test]
#[ignore = "needs the PocketTTS model and the real sherpa-onnx 2.0.3 DLL"]
fn the_real_model_speaks_a_sentence_for_about_the_expected_time() {
    let model_dir = PathBuf::from(std::env::var("REFRACT_TTS_MODEL_DIR").unwrap());
    let dll = PathBuf::from(std::env::var("REFRACT_SHERPA_DLL").unwrap());
    let scratch = tempdir().unwrap();
    let clip = scratch.path().join("stand-in.wav");
    // A buzzing 140 Hz tone with a slow amplitude wobble stands in for a recorded voice.
    let samples: Vec<i16> = (0..24_000 * 4)
        .map(|i| {
            let t = i as f32 / 24_000.0;
            let wobble = 0.6 + 0.4 * (t * 3.0).sin();
            ((t * 140.0 * std::f32::consts::TAU).sin() * wobble * 9_000.0) as i16
        })
        .collect();
    fs::write(&clip, wav_bytes(24_000, &samples)).unwrap();
    // A real recording, when given, beats the tone.
    let clip = std::env::var("REFRACT_TTS_CLIP").map_or(clip, PathBuf::from);

    let mut tts = SherpaPocketTts::new(dll);
    let info = tts.load(&model_dir, &clip, 2).unwrap();
    assert!(info.sample_rate >= 16_000, "rate {}", info.sample_rate);

    let sentence = "The build finished without errors. Two tests were skipped, and one file changed since the last run.";
    let mut heard = 0usize;
    let stats = tts
        .speak(sentence, &mut |chunk| {
            heard += chunk.len();
            true
        })
        .unwrap();
    assert!(heard > 0);
    assert!(stats.first_audio_ms.is_some());

    // Decided: the real 2.0.3 DLL speaks PocketTTS with no `ort` fallback and no newer DLL. It
    // measured 0.053 s of speech per character here (stand-in tone 5.3 s, English clip 5.4 s,
    // for 99 characters); the ADR spike's 0.037 s figure was too fast, so the check uses the
    // measured rate with the plan's 30 percent band.
    let expected_ms = sentence.len() as f64 * 53.0;
    let audio_ms = stats.audio_ms as f64;
    assert!(
        (audio_ms - expected_ms).abs() <= expected_ms * 0.30,
        "spoke {audio_ms} ms, expected about {expected_ms} ms"
    );
    println!(
        "tts: load {} ms, first audio {:?} ms, audio {} ms, infer {} ms",
        info.load_ms, stats.first_audio_ms, stats.audio_ms, stats.infer_ms
    );

    // Returning false from the callback stops the sentence early.
    let mut chunks = 0;
    let cut = tts
        .speak(sentence, &mut |_| {
            chunks += 1;
            false
        })
        .unwrap();
    assert!(cut.stopped);
    assert_eq!(chunks, 1);
}
