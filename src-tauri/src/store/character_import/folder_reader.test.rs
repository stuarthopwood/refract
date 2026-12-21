use super::*;

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::store::character_packs::{MAX_FRAME_BYTES, MAX_MANIFEST_BYTES};
use crate::test_scratch;

const FRAMES: [&str; 6] = [
    "idle",
    "working",
    "thinking",
    "excited",
    "surprised",
    "concerned",
];

fn png() -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(&13u32.to_be_bytes());
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&512u32.to_be_bytes());
    bytes.extend_from_slice(&512u32.to_be_bytes());
    bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
    bytes
}

fn manifest() -> serde_json::Value {
    json!({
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
    })
}

fn pack_dir() -> PathBuf {
    let dir = test_scratch::path("pack");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("manifest.json"), manifest().to_string()).unwrap();
    for frame in FRAMES {
        fs::write(dir.join(format!("{frame}.png")), png()).unwrap();
    }
    dir
}

fn replace_frame_with_dir(dir: &Path, frame: &str) {
    let path = dir.join(frame);
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
}

#[cfg(windows)]
fn symlink_file(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_file(target, link)
}

#[cfg(unix)]
fn symlink_file(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[test]
fn reads_the_manifest_and_every_frame() {
    let dir = pack_dir();
    let pack = read_folder(&dir).unwrap();
    assert_eq!(pack.manifest.id, "rivet");
    assert_eq!(pack.manifest_raw, fs::read(dir.join("manifest.json")).unwrap());
    assert_eq!(pack.frames.len(), FRAMES.len());
    for (name, bytes) in &pack.frames {
        assert!(name.ends_with(".png"), "{name}");
        assert_eq!(bytes, &png());
    }
}

#[test]
fn extra_files_in_the_folder_are_never_read() {
    let dir = pack_dir();
    fs::write(dir.join("Thumbs.db"), vec![7u8; 10 * 1024 * 1024]).unwrap();
    fs::create_dir(dir.join("nested")).unwrap();
    let pack = read_folder(&dir).unwrap();
    assert_eq!(pack.frames.len(), FRAMES.len());
    assert!(pack.frames.iter().all(|(name, _)| name != "Thumbs.db"));
}

#[test]
fn a_missing_manifest_is_not_a_pack() {
    let dir = pack_dir();
    fs::remove_file(dir.join("manifest.json")).unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::NotAPack(_))));
}

#[test]
fn an_unparseable_manifest_is_not_a_pack() {
    let dir = pack_dir();
    fs::write(dir.join("manifest.json"), b"{ not json").unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::NotAPack(_))));
}

#[test]
fn an_oversized_manifest_is_too_large() {
    let dir = pack_dir();
    fs::write(dir.join("manifest.json"), vec![b' '; MAX_MANIFEST_BYTES as usize + 1]).unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::TooLarge(_))));
}

#[test]
fn a_frame_not_named_by_the_fixed_rule_is_invalid() {
    let dir = pack_dir();
    let mut doc = manifest();
    doc["frames"]["idle"] = json!("my-idle.png");
    fs::write(dir.join("manifest.json"), doc.to_string()).unwrap();
    fs::write(dir.join("my-idle.png"), png()).unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::Invalid(_))));
}

#[test]
fn a_missing_frame_is_invalid() {
    let dir = pack_dir();
    fs::remove_file(dir.join("concerned.png")).unwrap();
    match read_folder(&dir) {
        Err(ImportError::Invalid(text)) => assert!(text.contains("concerned.png"), "{text}"),
        Err(other) => panic!("{other:?}"),
        Ok(_) => panic!("a pack with a missing frame was accepted"),
    }
}

#[test]
fn an_oversized_frame_is_too_large_and_one_at_the_cap_is_not() {
    let dir = pack_dir();
    let mut at_cap = png();
    at_cap.resize(MAX_FRAME_BYTES as usize, 0);
    fs::write(dir.join("working.png"), &at_cap).unwrap();
    assert!(read_folder(&dir).is_ok());

    at_cap.push(0);
    fs::write(dir.join("working.png"), &at_cap).unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::TooLarge(_))));
}

#[test]
fn a_frame_that_is_a_directory_is_invalid() {
    let dir = pack_dir();
    replace_frame_with_dir(&dir, "idle.png");
    assert!(matches!(read_folder(&dir), Err(ImportError::Invalid(_))));
}

#[test]
fn a_symlinked_frame_is_invalid() {
    let dir = pack_dir();
    let outside = test_scratch::path("outside.png");
    fs::write(&outside, png()).unwrap();
    fs::remove_file(dir.join("idle.png")).unwrap();
    // Creating a symlink needs a privilege some Windows accounts lack; nothing to assert then.
    if symlink_file(&outside, &dir.join("idle.png")).is_err() {
        return;
    }
    assert!(matches!(read_folder(&dir), Err(ImportError::Invalid(_))));
}

#[test]
fn a_missing_folder_is_unreadable() {
    let dir = test_scratch::path("absent");
    assert!(matches!(read_folder(&dir), Err(ImportError::Unreadable(_))));
}

#[test]
fn a_file_chosen_as_the_folder_is_not_a_pack() {
    let file = test_scratch::path("plain.txt");
    fs::write(&file, b"x").unwrap();
    assert!(matches!(read_folder(&file), Err(ImportError::NotAPack(_))));
}

#[test]
fn a_linked_folder_is_invalid() {
    let dir = pack_dir();
    let link = test_scratch::path("linked");
    #[cfg(windows)]
    test_scratch::make_junction(&link, &dir);
    #[cfg(unix)]
    if std::os::unix::fs::symlink(&dir, &link).is_err() {
        return;
    }
    assert!(matches!(read_folder(&link), Err(ImportError::Invalid(_))));
}
