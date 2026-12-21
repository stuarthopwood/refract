use super::*;

use std::fs;
use std::io::{Cursor, Write};
use std::path::PathBuf;

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::store::character_fixtures::{manifest_json, png};
use crate::test_scratch;

const ID: &str = "rivet-test";
const FRAMES: [&str; 6] = [
    "idle.png",
    "working.png",
    "thinking.png",
    "excited.png",
    "surprised.png",
    "concerned.png",
];
const FRAME_LIMIT: usize = MAX_FRAME_BYTES as usize;

/// A valid PNG header plus the frame's name, so each frame is distinguishable after a read.
fn frame_bytes(name: &str) -> Vec<u8> {
    let mut bytes = png(512, 512);
    bytes.extend_from_slice(name.as_bytes());
    bytes
}

/// A valid pack's entries, each name prefixed with `prefix`.
fn pack_entries(prefix: &str) -> Vec<(String, Vec<u8>)> {
    let mut entries = vec![(
        format!("{prefix}manifest.json"),
        manifest_json(ID).into_bytes(),
    )];
    for frame in FRAMES {
        entries.push((format!("{prefix}{frame}"), frame_bytes(frame)));
    }
    entries
}

fn stored() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
}

/// Names ending in `/` become directory entries.
fn build_with(entries: &[(String, Vec<u8>)], options: SimpleFileOptions) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        if name.ends_with('/') {
            writer.add_directory(name.as_str(), options).unwrap();
        } else {
            writer.start_file(name.as_str(), options).unwrap();
            writer.write_all(bytes).unwrap();
        }
    }
    writer.finish().unwrap().into_inner()
}

fn build(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    build_with(entries, stored())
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

/// Byte offsets of an entry's local header and central directory record.
fn header_offsets(bytes: &[u8], name: &str) -> (usize, usize) {
    let find = |signature: &[u8], name_at: usize| {
        let hits: Vec<usize> = (0..bytes.len().saturating_sub(signature.len()))
            .filter(|&at| {
                bytes[at..].starts_with(signature)
                    && bytes.get(at + name_at..at + name_at + name.len()) == Some(name.as_bytes())
            })
            .collect();
        assert_eq!(hits.len(), 1, "{name} has one header per signature");
        hits[0]
    };
    (find(b"PK\x03\x04", 30), find(b"PK\x01\x02", 46))
}

/// Sets general-purpose flag bit 0 (encrypted) in both headers, which must agree to get past the
/// crate's consistency check.
fn mark_encrypted(bytes: &mut [u8], name: &str) {
    let (local, central) = header_offsets(bytes, name);
    bytes[local + 6] |= 1;
    bytes[central + 8] |= 1;
}

fn set_method(bytes: &mut [u8], name: &str, method: u16) {
    let (local, central) = header_offsets(bytes, name);
    bytes[local + 8..local + 10].copy_from_slice(&method.to_le_bytes());
    bytes[central + 10..central + 12].copy_from_slice(&method.to_le_bytes());
}

fn set_declared_size(bytes: &mut [u8], name: &str, size: u32) {
    let (local, central) = header_offsets(bytes, name);
    bytes[local + 22..local + 26].copy_from_slice(&size.to_le_bytes());
    bytes[central + 24..central + 28].copy_from_slice(&size.to_le_bytes());
}

fn rejected(path: &Path) -> ImportError {
    match read_zip(path) {
        Err(err) => err,
        Ok(_) => panic!("the zip was accepted"),
    }
}

fn read_ok(path: &Path) -> PackBytes {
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
    assert_eq!(pack.manifest_raw, manifest_json(ID).into_bytes());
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
    assert_eq!(pack.manifest_raw, manifest_json(ID).into_bytes());
    assert_frames(&pack);
}

#[test]
fn a_frame_of_exactly_2_mib_is_accepted() {
    let mut entries = pack_entries("");
    entries[1].1 = vec![0; FRAME_LIMIT];
    let pack = read_ok(&save_entries(&entries));
    assert_eq!(
        pack.frames
            .iter()
            .find(|(n, _)| n == "idle.png")
            .unwrap()
            .1
            .len(),
        FRAME_LIMIT
    );
}

#[test]
fn a_frame_over_2_mib_is_too_large() {
    let mut entries = pack_entries("");
    entries[1].1 = vec![0; FRAME_LIMIT + 1];
    let ImportError::TooLarge(message) = rejected(&save_entries(&entries)) else {
        panic!("not TooLarge");
    };
    assert!(message.contains("2 MiB"), "{message}");
}

#[test]
fn a_zip_over_20_mib_is_too_large_before_it_is_parsed() {
    let path = test_scratch::path("big.zip");
    let file = fs::File::create(&path).unwrap();
    file.set_len(MAX_ARCHIVE_BYTES + 1).unwrap();
    drop(file);
    let ImportError::TooLarge(message) = rejected(&path) else {
        panic!("not TooLarge");
    };
    assert!(message.contains("20 MiB"), "{message}");
}

#[test]
fn a_parent_traversal_name_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].0 = "../manifest.json".to_string();
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
}

#[test]
fn an_absolute_name_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].0 = "/manifest.json".to_string();
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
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
    assert_eq!(entries.len(), MAX_ZIP_ENTRIES + 1);
    let ImportError::Invalid(message) = rejected(&save_entries(&entries)) else {
        panic!("not Invalid");
    };
    assert!(message.contains("more than 8 entries"), "{message}");
}

#[test]
fn the_entry_count_is_refused_before_the_headers_are_validated() {
    let mut entries = pack_entries("");
    entries.push(("a.txt".to_string(), vec![1]));
    entries.push(("b.txt".to_string(), vec![2]));
    let mut bytes = build(&entries);
    // A local/central method mismatch that header validation alone would report as Unreadable.
    let (local, _) = header_offsets(&bytes, "a.txt");
    bytes[local + 8] = 8;
    assert!(matches!(rejected(&save(&bytes)), ImportError::Invalid(_)));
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
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
}

#[test]
fn a_frame_name_in_the_wrong_case_is_invalid() {
    let mut entries = pack_entries("");
    entries[1].0 = "Idle.png".to_string();
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
}

#[test]
fn a_case_variant_beside_a_real_frame_is_invalid() {
    let mut entries = pack_entries("");
    entries.push(("Idle.png".to_string(), frame_bytes("idle.png")));
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
}

#[test]
fn an_encrypted_entry_is_unsupported() {
    let mut bytes = build(&pack_entries(""));
    mark_encrypted(&mut bytes, "idle.png");
    assert!(matches!(
        rejected(&save(&bytes)),
        ImportError::Unsupported(_)
    ));
}

#[test]
fn a_bzip2_entry_is_unsupported_not_invalid() {
    let mut bytes = build(&pack_entries(""));
    set_method(&mut bytes, "idle.png", 12);
    let err = rejected(&save(&bytes));
    assert!(matches!(err, ImportError::Unsupported(_)), "{err:?}");
}

#[test]
fn a_frame_whose_header_understates_its_size_is_refused() {
    let mut entries = pack_entries("");
    entries[1].1 = vec![0; FRAME_LIMIT + 1024];
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut bytes = build_with(&entries, deflated);
    set_declared_size(&mut bytes, "idle.png", 1024);
    // The zip crate stops reading at the declared size and reports it as an I/O error, so the
    // reader never buffers the lie; the 2 MiB cap in `read_capped` stays as the second wall.
    let err = rejected(&save(&bytes));
    assert!(matches!(err, ImportError::Unreadable(_)), "{err:?}");
}

#[test]
fn a_second_folder_entry_is_invalid() {
    let mut entries = vec![
        ("rivet/".to_string(), Vec::new()),
        ("other/".to_string(), Vec::new()),
    ];
    entries.extend(pack_entries("rivet/"));
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
}

#[test]
fn a_nested_folder_is_invalid() {
    let entries = pack_entries("rivet/deeper/");
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
}

#[test]
fn a_symlink_entry_is_invalid() {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in pack_entries("")
        .into_iter()
        .filter(|(n, _)| n != "idle.png")
    {
        writer.start_file(name.as_str(), stored()).unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer
        .add_symlink("idle.png", "working.png", stored())
        .unwrap();
    let path = save(&writer.finish().unwrap().into_inner());
    assert!(matches!(rejected(&path), ImportError::Invalid(_)));
}

#[test]
fn an_archive_without_a_manifest_is_not_a_pack() {
    let mut entries = pack_entries("");
    entries.remove(0);
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::NotAPack(_)
    ));
}

#[test]
fn a_manifest_that_does_not_parse_is_not_a_pack() {
    let mut entries = pack_entries("");
    entries[0].1 = b"{".to_vec();
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::NotAPack(_)
    ));
}

#[test]
fn a_manifest_over_64_kib_is_too_large() {
    let mut entries = pack_entries("");
    entries[0].1 = vec![b' '; MAX_MANIFEST_BYTES as usize + 1];
    let ImportError::TooLarge(message) = rejected(&save_entries(&entries)) else {
        panic!("not TooLarge");
    };
    assert!(message.contains("64 KiB"), "{message}");
}

#[test]
fn a_manifest_naming_a_frame_off_the_fixed_names_is_invalid() {
    let mut entries = pack_entries("");
    entries[0].1 = manifest_json(ID)
        .replace("\"idle.png\"", "\"mine.png\"")
        .into_bytes();
    assert!(matches!(
        rejected(&save_entries(&entries)),
        ImportError::Invalid(_)
    ));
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
