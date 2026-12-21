use super::*;

use std::fs;
use std::io::{Cursor, Write};
use std::path::PathBuf;

use serde_json::json;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::test_scratch;

const FRAMES: [&str; 6] = [
    "idle.png",
    "working.png",
    "thinking.png",
    "excited.png",
    "surprised.png",
    "concerned.png",
];
const FRAME_LIMIT: usize = 2 * 1024 * 1024;

fn frame_bytes(name: &str) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    bytes.extend_from_slice(name.as_bytes());
    bytes
}

fn manifest_json() -> String {
    json!({
        "schemaVersion": "1.0.0",
        "id": "rivet-test",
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
    .to_string()
}

/// A valid pack's entries, each name prefixed with `prefix`.
fn pack_entries(prefix: &str) -> Vec<(String, Vec<u8>)> {
    let mut entries = vec![(format!("{prefix}manifest.json"), manifest_json().into_bytes())];
    for frame in FRAMES {
        entries.push((format!("{prefix}{frame}"), frame_bytes(frame)));
    }
    entries
}

fn stored() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
}

/// Names ending in `/` become directory entries.
fn build(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        if name.ends_with('/') {
            writer.add_directory(name.as_str(), stored()).unwrap();
        } else {
            writer.start_file(name.as_str(), stored()).unwrap();
            writer.write_all(bytes).unwrap();
        }
    }
    writer.finish().unwrap().into_inner()
}

fn save(bytes: &[u8]) -> PathBuf {
    let path = test_scratch::path("pack.zip");
    fs::write(&path, bytes).unwrap();
    path
}

fn save_entries(entries: &[(String, Vec<u8>)]) -> PathBuf {
    save(&build(entries))
}

/// Same-length rename of an entry in both the local header and the central directory, which the
/// writer itself refuses to produce (duplicate names, backslashes).
fn rename_in_place(bytes: &mut [u8], from: &[u8], to: &[u8]) {
    assert_eq!(from.len(), to.len());
    let mut hits = 0;
    for at in 0..bytes.len().saturating_sub(from.len() - 1) {
        if &bytes[at..at + from.len()] == from {
            bytes[at..at + to.len()].copy_from_slice(to);
            hits += 1;
        }
    }
    assert_eq!(hits, 2, "the name appears once per header");
}

fn rejected(path: &std::path::Path) -> ImportError {
    match read_zip(path) {
        Err(err) => err,
        Ok(_) => panic!("the zip was accepted"),
    }
}

fn read_ok(path: &std::path::Path) -> PackBytes {
    match read_zip(path) {
        Ok(pack) => pack,
        Err(err) => panic!("the zip was rejected: {err:?}"),
    }
}

fn assert_frames(pack: &PackBytes) {
    let names: Vec<&str> = pack.frames.iter().map(|(name, _)| name.as_str()).collect();
    let mut expected = FRAMES.to_vec();
    expected.sort_unstable();
    let mut got = names.clone();
    got.sort_unstable();
    assert_eq!(got, expected);
    for (name, bytes) in &pack.frames {
        assert_eq!(bytes, &frame_bytes(name), "{name}");
    }
}

#[test]
fn a_flat_archive_yields_the_manifest_and_every_frame() {
    let pack = read_ok(&save_entries(&pack_entries("")));
    assert_eq!(pack.manifest.id, "rivet-test");
    assert_eq!(pack.manifest_raw, manifest_json().into_bytes());
    assert_frames(&pack);
}

#[test]
fn a_single_top_folder_with_its_own_entry_is_unwrapped() {
    let mut entries = vec![("rivet/".to_string(), Vec::new())];
    entries.extend(pack_entries("rivet/"));
    let pack = read_ok(&save_entries(&entries));
    assert_eq!(pack.manifest.id, "rivet-test");
    assert_frames(&pack);
}

#[test]
fn a_single_top_folder_without_a_folder_entry_is_unwrapped() {
    let pack = read_ok(&save_entries(&pack_entries("rivet/")));
    assert_eq!(pack.manifest.id, "rivet-test");
    assert_frames(&pack);
}

#[test]
fn deflated_entries_are_read() {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for (name, bytes) in pack_entries("") {
        writer.start_file(name.as_str(), options).unwrap();
        writer.write_all(&bytes).unwrap();
    }
    let pack = read_ok(&save(&writer.finish().unwrap().into_inner()));
    assert_eq!(pack.manifest_raw, manifest_json().into_bytes());
    assert_frames(&pack);
}

#[test]
fn a_frame_of_exactly_2_mib_is_accepted() {
    let mut entries = pack_entries("");
    entries[1].1 = vec![0; FRAME_LIMIT];
    let pack = read_ok(&save_entries(&entries));
    assert_eq!(pack.frames.iter().find(|(n, _)| n == "idle.png").unwrap().1.len(), FRAME_LIMIT);
}

#[test]
fn a_frame_over_2_mib_is_too_large() {
    let mut entries = pack_entries("");
    entries[1].1 = vec![0; FRAME_LIMIT + 1];
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::TooLarge(_)));
}

#[test]
fn a_zip_over_20_mib_is_too_large_before_it_is_parsed() {
    let path = test_scratch::path("big.zip");
    let file = fs::File::create(&path).unwrap();
    file.set_len(20 * 1024 * 1024 + 1).unwrap();
    drop(file);
    assert!(matches!(rejected(&path), ImportError::TooLarge(_)));
}

#[test]
fn a_parent_traversal_name_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].0 = "../manifest.json".to_string();
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn an_absolute_name_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].0 = "/manifest.json".to_string();
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn a_backslash_name_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].0 = "dir_manifest.json".to_string();
    let mut bytes = build(&entries);
    rename_in_place(&mut bytes, b"dir_manifest.json", b"dir\\manifest.json");
    assert!(matches!(rejected(&save(&bytes)), ImportError::Invalid(_)));
}

#[test]
fn a_duplicate_entry_name_is_invalid() {
    let mut entries = pack_entries("");
    entries.push(("idlX.png".to_string(), frame_bytes("idle.png")));
    let mut bytes = build(&entries);
    rename_in_place(&mut bytes, b"idlX.png", b"idle.png");
    assert!(matches!(rejected(&save(&bytes)), ImportError::Invalid(_)));
}

#[test]
fn more_than_eight_entries_are_invalid() {
    let mut entries = pack_entries("");
    entries.push(("a.txt".to_string(), vec![1]));
    entries.push(("b.txt".to_string(), vec![2]));
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn an_unknown_file_is_invalid_and_its_name_is_not_echoed() {
    let mut entries = pack_entries("");
    entries.push(("SECRET-NAME.txt".to_string(), vec![1]));
    let ImportError::Invalid(message) = rejected(&save_entries(&entries)) else {
        panic!("not Invalid");
    };
    assert!(!message.contains("SECRET-NAME"), "{message}");
}

#[test]
fn a_missing_frame_is_invalid() {
    let mut entries = pack_entries("");
    entries.pop();
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn a_frame_name_in_the_wrong_case_is_invalid() {
    let mut entries = pack_entries("");
    entries[1].0 = "Idle.png".to_string();
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn a_second_folder_entry_is_invalid() {
    let mut entries = vec![("rivet/".to_string(), Vec::new()), ("other/".to_string(), Vec::new())];
    entries.extend(pack_entries("rivet/"));
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn a_nested_folder_is_invalid() {
    let entries = pack_entries("rivet/deeper/");
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn a_symlink_entry_is_invalid() {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in pack_entries("").into_iter().filter(|(n, _)| n != "idle.png") {
        writer.start_file(name.as_str(), stored()).unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer.add_symlink("idle.png", "working.png", stored()).unwrap();
    let path = save(&writer.finish().unwrap().into_inner());
    assert!(matches!(rejected(&path), ImportError::Invalid(_)));
}

#[test]
fn an_archive_without_a_manifest_is_not_a_pack() {
    let mut entries = pack_entries("");
    entries.remove(0);
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::NotAPack(_)));
}

#[test]
fn a_manifest_that_does_not_parse_is_not_a_pack() {
    let mut entries = pack_entries("");
    entries[0].1 = b"{".to_vec();
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::NotAPack(_)));
}

#[test]
fn a_manifest_over_64_kib_is_too_large() {
    let mut entries = pack_entries("");
    entries[0].1 = vec![b' '; 64 * 1024 + 1];
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::TooLarge(_)));
}

#[test]
fn a_manifest_naming_a_frame_off_the_fixed_names_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].1 = manifest_json().replace("\"idle.png\"", "\"mine.png\"").into_bytes();
    assert!(matches!(rejected(&save_entries(&entries)), ImportError::Invalid(_)));
}

#[test]
fn a_file_that_is_not_a_zip_is_unreadable() {
    let path = save(b"this is not a zip archive");
    assert!(matches!(rejected(&path), ImportError::Unreadable(_)));
}

#[test]
fn a_missing_file_is_unreadable() {
    let path = test_scratch::path("absent.zip");
    assert!(matches!(rejected(&path), ImportError::Unreadable(_)));
}
