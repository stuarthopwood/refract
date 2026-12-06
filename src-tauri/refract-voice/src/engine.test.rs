use std::fs;
use std::path::PathBuf;

use tempfile::tempdir;

use super::*;

fn recognizer_without_dll() -> SherpaRecognizer {
    SherpaRecognizer::new(PathBuf::from("no-such-dir").join(SHERPA_DLL_NAME))
}

fn small_model(dir: &Path, bytes: &[u8]) -> Vec<ModelFile> {
    fs::write(dir.join("a.bin"), bytes).unwrap();
    vec![ModelFile {
        name: "a.bin",
        bytes: 4,
    }]
}

#[test]
fn missing_model_folder_is_model_missing() {
    let dir = tempdir().unwrap();
    let mut recognizer = recognizer_without_dll();
    let err = recognizer.load(&dir.path().join("absent"), 2).unwrap_err();
    assert_eq!(err.code, ErrorCode::ModelMissing);
}

#[test]
fn empty_model_folder_is_model_missing() {
    let dir = tempdir().unwrap();
    let mut recognizer = recognizer_without_dll();
    let err = recognizer.load(dir.path(), 2).unwrap_err();
    assert_eq!(err.code, ErrorCode::ModelMissing);
}

#[test]
fn a_manifest_file_absent_from_a_populated_folder_is_model_missing() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("unrelated.txt"), b"x").unwrap();
    let mut recognizer = recognizer_without_dll();
    let err = recognizer.load(dir.path(), 2).unwrap_err();
    assert_eq!(err.code, ErrorCode::ModelMissing);
    assert!(err.message.contains(MODEL_FILES[0].name));
}

#[test]
fn a_wrong_size_file_is_model_corrupt() {
    let dir = tempdir().unwrap();
    // The first manifest file is 745 MB; one byte is plainly the wrong size.
    fs::write(dir.path().join(MODEL_FILES[0].name), b"x").unwrap();
    let mut recognizer = recognizer_without_dll();
    let err = recognizer.load(dir.path(), 2).unwrap_err();
    assert_eq!(err.code, ErrorCode::ModelCorrupt);
}

#[test]
fn a_missing_dll_is_internal_once_the_model_checks_out() {
    let dir = tempdir().unwrap();
    let mut recognizer = recognizer_without_dll();
    recognizer.files = small_model(dir.path(), b"abcd");
    let err = recognizer.load(dir.path(), 2).unwrap_err();
    assert_eq!(err.code, ErrorCode::Internal);
    assert!(err.message.contains(SHERPA_DLL_NAME));
}

#[test]
fn a_failed_load_leaves_nothing_loaded() {
    let dir = tempdir().unwrap();
    let mut recognizer = recognizer_without_dll();
    recognizer.files = small_model(dir.path(), b"abcd");
    recognizer.load(dir.path(), 2).unwrap_err();
    let err = recognizer.transcribe(&[0.0; 160]).unwrap_err();
    assert_eq!(err.code, ErrorCode::Internal);
}

#[cfg(windows)]
#[test]
fn dll_paths_get_backslashes_so_the_altered_search_path_applies() {
    assert_eq!(
        native_separators(Path::new("C:/app/bin\\sherpa-onnx-c-api.dll")),
        PathBuf::from(r"C:\app\bin\sherpa-onnx-c-api.dll")
    );
}

// Needs the real DLL and the downloaded model, so it cannot run where neither exists. Set
// REFRACT_VOICE_DLL, REFRACT_VOICE_MODEL_DIR and
// REFRACT_VOICE_WAV (16 kHz mono 16-bit PCM) and the optional REFRACT_VOICE_EXPECT substring.
#[test]
#[ignore = "needs sherpa-onnx-c-api.dll, the downloaded ~800 MB model and a fixture WAV"]
fn real_model_transcribes_a_fixture_wav() {
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set"));
    let wav = fs::read(var("REFRACT_VOICE_WAV")).unwrap();
    let samples = pcm16_mono_samples(&wav);

    let mut recognizer = SherpaRecognizer::new(PathBuf::from(var("REFRACT_VOICE_DLL")));
    recognizer
        .load(Path::new(&var("REFRACT_VOICE_MODEL_DIR")), 2)
        .unwrap();
    let transcript = recognizer.transcribe(&samples).unwrap();

    assert!(!transcript.text.is_empty());
    if let Ok(expect) = std::env::var("REFRACT_VOICE_EXPECT") {
        assert!(
            transcript
                .text
                .to_lowercase()
                .contains(&expect.to_lowercase()),
            "transcript {:?} lacks {expect:?}",
            transcript.text
        );
    }
}

fn pcm16_mono_samples(wav: &[u8]) -> Vec<f32> {
    let data = wav
        .windows(4)
        .position(|w| w == b"data")
        .expect("no data chunk");
    wav[data + 8..]
        .chunks_exact(2)
        .map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0)
        .collect()
}
