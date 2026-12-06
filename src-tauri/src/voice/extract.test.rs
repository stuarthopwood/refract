use std::path::Path;

use tar::EntryType;

use super::*;
use crate::voice::test_support::{tar_bz2, tts_manifest_for, TarEntry};

const WEIGHTS: &[u8] = b"weights";
const LICENSE: &[u8] = b"CC BY 4.0";

fn manifest(archive: &[u8]) -> TtsManifest {
    tts_manifest_for(archive, &[("w.onnx", WEIGHTS), ("LICENSE", LICENSE)])
}

fn good_entries() -> Vec<TarEntry<'static>> {
    vec![
        TarEntry {
            name: "m/",
            kind: EntryType::Directory,
            data: b"",
        },
        TarEntry::file("m/w.onnx", WEIGHTS),
        TarEntry::file("m/LICENSE", LICENSE),
    ]
}

/// Writes `entries` as an archive in a fresh folder and extracts it; returns the folder, the
/// target and the outcome.
fn extract(
    entries: &[TarEntry],
) -> (
    tempfile::TempDir,
    std::path::PathBuf,
    Result<(), ExtractError>,
) {
    let dir = tempfile::tempdir().unwrap();
    let archive = tar_bz2(entries);
    let path = dir.path().join("m.tar.bz2");
    std::fs::write(&path, &archive).unwrap();
    // The manifest always describes the good archive, so any deviation is a mismatch.
    let manifest = manifest(&tar_bz2(&good_entries()));
    let target = dir.path().join("model").join("pockettts");
    std::fs::create_dir_all(target.parent().unwrap()).unwrap();
    let outcome = extract_model(&path, &manifest, &target);
    (dir, target, outcome)
}

fn nothing_left_behind(dir: &Path) {
    let names: Vec<String> = std::fs::read_dir(dir.join("model"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(names.is_empty(), "left behind: {names:?}");
}

#[test]
fn a_good_archive_is_unpacked_and_verified() {
    let (_dir, target, outcome) = extract(&good_entries());

    assert_eq!(outcome, Ok(()));
    assert_eq!(std::fs::read(target.join("w.onnx")).unwrap(), WEIGHTS);
    assert_eq!(std::fs::read(target.join("LICENSE")).unwrap(), LICENSE);
    assert!(!target.with_extension("tmp").exists());
}

#[test]
fn a_parent_path_is_rejected_and_nothing_is_written_outside() {
    let mut entries = good_entries();
    entries.push(TarEntry::file("m/../evil", b"x"));
    let (dir, _target, outcome) = extract(&entries);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    assert!(!dir.path().join("evil").exists());
    assert!(!dir.path().join("model").join("evil").exists());
    nothing_left_behind(dir.path());
}

#[test]
fn a_bare_parent_path_is_rejected() {
    let (dir, _target, outcome) = extract(&[TarEntry::file("../evil", b"x")]);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    assert!(!dir.path().join("evil").exists());
}

#[test]
fn a_symlink_entry_is_rejected() {
    let mut entries = good_entries();
    entries.push(TarEntry {
        name: "m/link",
        kind: EntryType::Symlink,
        data: b"",
    });
    let (dir, _target, outcome) = extract(&entries);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    nothing_left_behind(dir.path());
}

#[test]
fn a_hard_link_entry_is_rejected() {
    let (_dir, _target, outcome) = extract(&[TarEntry {
        name: "m/w.onnx",
        kind: EntryType::Link,
        data: b"",
    }]);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
}

#[test]
fn absolute_and_drive_letter_entries_are_rejected() {
    for name in ["/etc/evil", "C:\\x", "C:/x", "m\\w.onnx"] {
        let (dir, _target, outcome) = extract(&[TarEntry::file(name, b"x")]);

        assert!(matches!(outcome, Err(ExtractError::Corrupt(_))), "{name}");
        nothing_left_behind(dir.path());
    }
}

/// Mirrors the published archive: a nested sample folder and files the manifest does not list.
fn entries_with_extras() -> Vec<TarEntry<'static>> {
    let mut entries = good_entries();
    entries.push(TarEntry {
        name: "m/test_wavs/",
        kind: EntryType::Directory,
        data: b"",
    });
    entries.push(TarEntry::file("m/test_wavs/a.wav", b"wav"));
    entries.push(TarEntry::file("m/README.md", b"readme"));
    entries
}

#[test]
fn extra_folders_and_files_inside_the_model_folder_are_skipped() {
    let (_dir, target, outcome) = extract(&entries_with_extras());

    assert_eq!(outcome, Ok(()));
    let mut names: Vec<String> = std::fs::read_dir(&target)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["LICENSE", "w.onnx"]);
}

#[test]
fn a_symlink_beside_skipped_extras_is_still_rejected() {
    let mut entries = entries_with_extras();
    entries.push(TarEntry {
        name: "m/test_wavs/link",
        kind: EntryType::Symlink,
        data: b"",
    });
    let (dir, _target, outcome) = extract(&entries);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    nothing_left_behind(dir.path());
}

#[test]
fn an_extra_file_outside_the_model_folder_is_rejected() {
    let mut entries = entries_with_extras();
    entries.push(TarEntry::file("other/README.md", b"x"));
    let (dir, _target, outcome) = extract(&entries);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    nothing_left_behind(dir.path());
}

#[test]
fn skipped_entries_beyond_the_byte_budget_are_rejected() {
    // The budget is twice the manifest's total, so this one extra file is over it.
    let big = vec![0u8; 2 * (WEIGHTS.len() + LICENSE.len()) + 1];
    let mut entries = good_entries();
    entries.push(TarEntry::file("m/test_wavs/big.wav", &big));
    let (dir, target, outcome) = extract(&entries);

    let Err(ExtractError::Corrupt(message)) = outcome else {
        panic!("expected corrupt, got {outcome:?}");
    };
    assert!(message.contains("extra data"), "{message}");
    assert!(!target.exists());
    nothing_left_behind(dir.path());
}

#[test]
fn skipped_entries_that_come_to_exactly_the_byte_budget_are_accepted() {
    let exact = vec![0u8; 2 * (WEIGHTS.len() + LICENSE.len())];
    let mut entries = good_entries();
    entries.push(TarEntry::file("m/test_wavs/exact.wav", &exact));
    let (_dir, target, outcome) = extract(&entries);

    assert_eq!(outcome, Ok(()));
    assert!(target.join("w.onnx").exists());
    assert!(!target.join("test_wavs").exists());
}

#[test]
fn an_unsafe_skipped_name_inside_the_model_folder_is_rejected() {
    for name in ["m/test_wavs/..\\x", "m/test_wavs/C:x", "m/test_wavs/../x"] {
        let mut entries = entries_with_extras();
        entries.push(TarEntry::file(name, b"x"));
        let (dir, _target, outcome) = extract(&entries);

        assert!(matches!(outcome, Err(ExtractError::Corrupt(_))), "{name}");
        nothing_left_behind(dir.path());
    }
}

#[test]
fn a_tampered_file_deletes_the_folder() {
    let (dir, target, outcome) = extract(&[
        TarEntry::file("m/w.onnx", b"tampered"),
        TarEntry::file("m/LICENSE", LICENSE),
    ]);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    assert!(!target.exists());
    nothing_left_behind(dir.path());
}

#[test]
fn a_file_larger_than_the_manifest_says_is_rejected() {
    let big = vec![7u8; WEIGHTS.len() + 100];
    let (dir, _target, outcome) = extract(&[
        TarEntry::file("m/w.onnx", &big),
        TarEntry::file("m/LICENSE", LICENSE),
    ]);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    nothing_left_behind(dir.path());
}

#[test]
fn a_missing_file_fails_verification() {
    let (dir, target, outcome) = extract(&[TarEntry::file("m/w.onnx", WEIGHTS)]);

    let Err(ExtractError::Corrupt(message)) = outcome else {
        panic!("expected corrupt, got {outcome:?}");
    };
    assert!(message.contains("LICENSE"), "{message}");
    assert!(!target.exists());
    nothing_left_behind(dir.path());
}

#[test]
fn a_repeated_file_is_rejected() {
    let mut entries = good_entries();
    entries.push(TarEntry::file("m/w.onnx", WEIGHTS));
    let (_dir, _target, outcome) = extract(&entries);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
}

#[test]
fn an_unreadable_archive_is_corrupt() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("m.tar.bz2");
    std::fs::write(&path, b"not bzip2 at all").unwrap();
    let target = dir.path().join("pockettts");

    let outcome = extract_model(&path, &manifest(b"x"), &target);

    assert!(matches!(outcome, Err(ExtractError::Corrupt(_))));
    assert!(!target.exists());
}

#[test]
fn an_older_model_folder_is_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("m.tar.bz2");
    std::fs::write(&path, tar_bz2(&good_entries())).unwrap();
    let target = dir.path().join("pockettts");
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(target.join("stale.bin"), b"old").unwrap();

    extract_model(&path, &manifest(&tar_bz2(&good_entries())), &target).unwrap();

    assert!(!target.join("stale.bin").exists());
    assert!(target.join("w.onnx").exists());
}
