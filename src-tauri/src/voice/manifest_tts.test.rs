use super::*;

const GOOD_SHA: &str = "d2f8bfbb1fa399f207cde85aa3fabee0d67f6730cb31cbf31832c10de69f9c3c";

const VOICE_URL: &str = "https://example.test/v/voice.wav";

fn with(folder: &str, url: &str, files: &str) -> String {
    with_voice(folder, url, files, VOICE_URL)
}

fn with_voice(folder: &str, url: &str, files: &str, voice: &str) -> String {
    format!(
        r#"{{"version":1,"archive":{{"url":"{url}","bytes":9,"sha256":"{GOOD_SHA}"}},"folder":"{folder}","files":[{files}],"voice":{{"url":"{voice}","bytes":5,"sha256":"{GOOD_SHA}"}}}}"#
    )
}

fn file(path: &str) -> String {
    format!(r#"{{"path":"{path}","bytes":1,"sha256":"{GOOD_SHA}"}}"#)
}

const URL: &str = "https://example.test/a/m.tar.bz2";

#[test]
fn the_pinned_manifest_names_the_archive_and_the_model_files() {
    let manifest = TtsManifest::pinned();

    assert_eq!(manifest.archive.bytes, 98_337_865);
    assert_eq!(
        manifest.archive.sha256,
        "f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293"
    );
    assert!(manifest
        .archive
        .url
        .starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/"));
    let paths: Vec<&str> = manifest.files.iter().map(|f| f.path.as_str()).collect();
    for required in [
        "lm_main.int8.onnx",
        "encoder.onnx",
        "decoder.int8.onnx",
        "text_conditioner.onnx",
        "lm_flow.int8.onnx",
        "token_scores.json",
        "vocab.json",
        "LICENSE",
    ] {
        assert!(paths.contains(&required), "{required}");
    }
}

#[test]
fn the_default_voice_is_alba_mackenna_casual_pinned_to_a_commit_and_its_checksum() {
    let manifest = TtsManifest::pinned();

    assert_eq!(
        manifest.voice.url,
        "https://huggingface.co/kyutai/tts-voices/resolve/323332d33f997de8394f24a193e1a76df720e01a/alba-mackenna/casual.wav"
    );
    assert_eq!(manifest.voice.bytes, 958_542);
    assert_eq!(
        manifest.voice.sha256,
        "46264e83cb99115c3d210260e029117566d9c64f20266d10daa78107759ede3e"
    );
    let voice = manifest.voice_manifest();
    assert_eq!(voice.url_for(&voice.files[0]), manifest.voice.url);
}

#[test]
fn the_installed_folder_holds_the_weights_and_the_default_voice() {
    let manifest = TtsManifest::pinned();
    let model_dir = std::path::Path::new("pockettts");

    let installed = manifest.files_manifest();

    assert_eq!(installed.files.len(), manifest.files.len() + 1);
    assert!(installed.files.iter().any(|f| f.path == "casual.wav"));
    assert_eq!(
        manifest.weights_manifest().files.len(),
        manifest.files.len()
    );
    assert_eq!(
        manifest.default_voice_path(model_dir),
        model_dir.join("casual.wav")
    );
}

#[test]
fn an_unpinned_or_non_wav_voice_url_or_one_shadowing_a_weight_is_rejected() {
    for voice in [
        "http://example.test/voice.wav",
        "https://example.test/voice.mp3",
        "voice.wav",
    ] {
        assert!(
            TtsManifest::parse(&with_voice("m", URL, &file("a"), voice)).is_err(),
            "{voice}"
        );
    }
    let err = TtsManifest::parse(&with_voice(
        "m",
        URL,
        &file("a.wav"),
        "https://x.test/a.wav",
    ))
    .unwrap_err();
    assert!(err.contains("duplicate"), "{err}");
}

#[test]
fn every_pinned_hash_and_path_is_well_formed() {
    let manifest = TtsManifest::pinned();

    assert!(is_lower_hex_sha256(&manifest.archive.sha256));
    for file in &manifest.files {
        assert!(is_lower_hex_sha256(&file.sha256), "{}", file.path);
        assert!(is_safe_relative_path(&file.path), "{}", file.path);
    }
}

#[test]
fn pinned_paths_are_unique() {
    let files = &TtsManifest::pinned().files;
    for (index, file) in files.iter().enumerate() {
        assert!(
            files[index + 1..].iter().all(|o| o.path != file.path),
            "{}",
            file.path
        );
    }
}

#[test]
fn the_weights_and_licence_sum_to_198_3_megabytes() {
    let sum = TtsManifest::pinned().total_bytes() as f64 / 1_000_000.0;

    assert!((sum - 198.3).abs() < 0.1, "{sum}");
}

#[test]
fn the_archive_manifest_is_one_file_named_after_the_url() {
    let archive = TtsManifest::pinned().archive_manifest();

    assert_eq!(archive.files.len(), 1);
    assert_eq!(
        archive.url_for(&archive.files[0]),
        TtsManifest::pinned().archive.url
    );
    assert_eq!(archive.total_bytes(), 98_337_865);
}

#[test]
fn a_path_that_could_leave_the_model_folder_is_rejected() {
    for path in ["../evil", "/abs", "C:evil", "C:/evil", "a\\\\b", "", "a//b"] {
        let err = TtsManifest::parse(&with("m", URL, &file(path))).unwrap_err();
        assert!(err.contains("unsafe manifest path"), "{path}: {err}");
    }
}

#[test]
fn a_duplicate_path_is_rejected() {
    let files = format!("{},{}", file("a"), file("a"));

    let err = TtsManifest::parse(&with("m", URL, &files)).unwrap_err();

    assert!(err.contains("duplicate"), "{err}");
}

#[test]
fn an_unsafe_folder_or_archive_url_is_rejected() {
    for folder in ["..", "a/b", "", "C:x"] {
        assert!(
            TtsManifest::parse(&with(folder, URL, &file("a"))).is_err(),
            "{folder}"
        );
    }
    for url in [
        "http://example.test/m.tar.bz2",
        "https://example.test/m.zip",
        "m.tar.bz2",
    ] {
        assert!(
            TtsManifest::parse(&with("m", url, &file("a"))).is_err(),
            "{url}"
        );
    }
}
