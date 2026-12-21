use super::*;

use std::fs;

use crate::avatar::manifest::AvatarManifest;
use crate::store::character_fixtures::{manifest_json, png};
use crate::test_scratch;

fn manifest_text() -> String {
    manifest_json("rivet")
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
    let manifest = parse_manifest(manifest_text().as_bytes()).unwrap();
    assert_eq!(manifest.id, "rivet");
    assert_eq!(manifest.short_name, "Rivet");
    check_frame_names(&manifest).unwrap();
}

#[test]
fn a_manifest_at_the_size_cap_parses_and_one_byte_more_is_refused() {
    let mut bytes = manifest_text().into_bytes();
    bytes.resize(MAX_MANIFEST_BYTES as usize, b' ');
    assert!(parse_manifest(&bytes).is_ok());
    bytes.push(b' ');
    assert_eq!(parse_manifest(&bytes).unwrap_err(), "larger than 64 KiB");
}

#[test]
fn a_manifest_that_is_not_utf8_is_refused() {
    let mut bytes = manifest_text().into_bytes();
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
    let text = manifest_text().replace("\"1.0.0\"", "\"2.0.0\"");
    assert!(parse_manifest(text.as_bytes()).is_err());
}

#[test]
fn a_frame_file_with_another_name_is_refused() {
    let text = manifest_text().replace("\"idle.png\"", "\"../idle.png\"");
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
