use super::*;

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::store::character_fixtures::{manifest_json, png, write_pack};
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

fn manifest() -> serde_json::Value {
    serde_json::from_str(&manifest_json("rivet")).unwrap()
}

fn pack_dir() -> PathBuf {
    let dir = test_scratch::path("pack");
    fs::create_dir_all(&dir).unwrap();
    write_pack(&dir, "rivet");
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
    assert_eq!(
        pack.manifest_raw,
        fs::read(dir.join("manifest.json")).unwrap()
    );
    assert_eq!(pack.frames.len(), FRAMES.len());
    for (name, bytes) in &pack.frames {
        assert!(name.ends_with(".png"), "{name}");
        assert_eq!(bytes, &png(512, 512));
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
    fs::write(
        dir.join("manifest.json"),
        vec![b' '; MAX_MANIFEST_BYTES as usize + 1],
    )
    .unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::TooLarge(_))));
}

#[test]
fn a_frame_not_named_by_the_fixed_rule_is_invalid() {
    let dir = pack_dir();
    let mut doc = manifest();
    doc["frames"]["idle"] = json!("my-idle.png");
    fs::write(dir.join("manifest.json"), doc.to_string()).unwrap();
    fs::write(dir.join("my-idle.png"), png(512, 512)).unwrap();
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
    let mut at_cap = png(512, 512);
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
#[cfg_attr(windows, ignore = "needs symlink privilege")]
fn a_symlinked_frame_is_invalid() {
    let dir = pack_dir();
    let outside = test_scratch::path("outside.png");
    fs::write(&outside, png(512, 512)).unwrap();
    fs::remove_file(dir.join("idle.png")).unwrap();
    symlink_file(&outside, &dir.join("idle.png")).unwrap();
    assert!(matches!(read_folder(&dir), Err(ImportError::Invalid(_))));
}

#[cfg(windows)]
#[test]
fn a_frame_that_is_a_junction_is_invalid() {
    let dir = pack_dir();
    let target = test_scratch::path("junction-target");
    fs::create_dir_all(&target).unwrap();
    fs::remove_file(dir.join("idle.png")).unwrap();
    test_scratch::make_junction(&dir.join("idle.png"), &target);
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
    std::os::unix::fs::symlink(&dir, &link).unwrap();
    assert!(matches!(read_folder(&link), Err(ImportError::Invalid(_))));
}
