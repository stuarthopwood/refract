use super::*;

use std::fs;

use crate::avatar::manifest::AvatarManifest;
use crate::test_scratch;

const MANIFEST: &str = r##"{
    "schemaVersion": "1.0.0",
    "id": "rivet",
    "name": "Rivet character",
    "shortName": "Rivet",
    "isTransparent": true,
    "canvasResolution": 512,
    "accentHex": "#59cfc0",
    "chatCrop": { "scale": 1.32, "focusY": 0.49 },
    "landmarks": {
        "origin": "bottom-left-uv",
        "leftEyeUV": [0.434, 0.582],
        "rightEyeUV": [0.654, 0.584],
        "eyeRadiusUV": [0.046, 0.024],
        "mouthUV": [0.549, 0.525],
        "mouthRadiusUV": [0.034, 0.012],
        "lidColorLinear": [0.22, 0.24, 0.28]
    },
    "frames": {
        "idle": "idle.png",
        "working": "working.png",
        "thinking": "thinking.png",
        "excited": "excited.png",
        "surprised": "surprised.png",
        "concerned": "concerned.png"
    },
    "emotionToFrame": {
        "idle": "idle", "happy": "idle", "listening": "idle", "sleepy": "idle",
        "working": "working",
        "thinking": "thinking", "waiting": "thinking", "smug": "thinking",
        "excited": "excited", "amused": "excited",
        "surprised": "surprised", "confused": "surprised",
        "concerned": "concerned", "sad": "concerned"
    }
}"##;

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&13u32.to_be_bytes());
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
    bytes
}

/// A fresh folder holding `count` empty files.
fn root_with_files(count: usize) -> std::path::PathBuf {
    let root = test_scratch::path("root");
    fs::create_dir_all(&root).unwrap();
    for n in 0..count {
        fs::write(root.join(format!("f{n:04}.txt")), b"").unwrap();
    }
    root
}

#[test]
fn parses_a_valid_manifest_with_fixed_frame_names() {
    let manifest = parse_manifest(MANIFEST.as_bytes()).unwrap();
    assert_eq!(manifest.id, "rivet");
    assert_eq!(manifest.short_name, "Rivet");
    check_frame_names(&manifest).unwrap();
}

#[test]
fn a_manifest_at_the_size_cap_parses_and_one_byte_more_is_refused() {
    let mut bytes = MANIFEST.as_bytes().to_vec();
    bytes.resize(MAX_MANIFEST_BYTES as usize, b' ');
    assert!(parse_manifest(&bytes).is_ok());
    bytes.push(b' ');
    assert_eq!(parse_manifest(&bytes).unwrap_err(), "larger than 64 KiB");
}

#[test]
fn a_manifest_that_is_not_utf8_is_refused() {
    let mut bytes = MANIFEST.as_bytes().to_vec();
    bytes.push(0xff);
    assert_eq!(parse_manifest(&bytes).unwrap_err(), "not UTF-8 text");
}

#[test]
fn truncated_json_is_described_without_echoing_the_bytes() {
    let reason = parse_manifest(b"{\"id\": \"SECRET").unwrap_err();
    assert!(reason.starts_with("ends too early"), "{reason}");
    assert!(!reason.contains("SECRET"), "{reason}");
}

#[test]
fn a_manifest_that_fails_validation_is_refused() {
    let text = MANIFEST.replace("\"1.0.0\"", "\"2.0.0\"");
    assert!(parse_manifest(text.as_bytes()).is_err());
}

#[test]
fn a_frame_file_with_another_name_is_refused() {
    let text = MANIFEST.replace("\"idle.png\"", "\"../idle.png\"");
    let manifest = AvatarManifest::from_json_str(&text).unwrap();
    let reason = check_frame_names(&manifest).unwrap_err();
    assert!(reason.contains("must be named idle.png"), "{reason}");
}

#[test]
fn png_header_accepts_only_a_512_square_png() {
    assert_eq!(check_png_header(&png(512, 512)), Ok(()));
    assert_eq!(
        check_png_header(&png(256, 512)).unwrap_err(),
        "not 512 by 512 pixels"
    );
    assert_eq!(
        check_png_header(&png(512, 1024)).unwrap_err(),
        "not 512 by 512 pixels"
    );
}

#[test]
fn png_header_refuses_a_wrong_signature_or_short_bytes() {
    let mut wrong = png(512, 512);
    wrong[1] = b'X';
    assert_eq!(check_png_header(&wrong).unwrap_err(), "not a PNG image");
    let short = png(512, 512);
    assert_eq!(
        check_png_header(&short[..PNG_HEADER_LEN - 1]).unwrap_err(),
        "not a PNG image"
    );
}

#[test]
fn bounded_entries_counts_up_to_the_cap_and_gives_up_past_it() {
    let full = root_with_files(MAX_ENTRIES);
    assert_eq!(
        bounded_entries(&full).unwrap().map(|e| e.len()),
        Some(MAX_ENTRIES)
    );
    let over = root_with_files(MAX_ENTRIES + 1);
    assert!(bounded_entries(&over).unwrap().is_none());
}

#[test]
fn bounded_entries_of_a_missing_folder_is_an_error() {
    let missing = test_scratch::path("missing");
    assert!(bounded_entries(&missing).is_err());
}
