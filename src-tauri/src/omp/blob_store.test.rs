// Tests for saving into the blob store (#431).

use super::*;
use sha2::{Digest, Sha256};

fn png_bytes(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = vec![0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    bytes.extend_from_slice(&[0, 0, 0, 13]);
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&width.to_be_bytes());
    bytes.extend_from_slice(&height.to_be_bytes());
    bytes
}

fn hash_of(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[test]
fn save_names_the_file_by_the_hash_of_its_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = png_bytes(4, 3);
    let path = save_blob_in(dir.path(), &bytes).unwrap();
    assert_eq!(
        path.file_name().unwrap().to_string_lossy(),
        format!("{}.png", hash_of(&bytes))
    );
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
}

#[test]
fn saving_the_same_bytes_again_is_a_no_op() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = png_bytes(4, 3);
    let first = save_blob_in(dir.path(), &bytes).unwrap();
    let modified = std::fs::metadata(&first).unwrap().modified().unwrap();
    let second = save_blob_in(dir.path(), &bytes).unwrap();
    assert_eq!(first, second);
    assert_eq!(
        std::fs::metadata(&second).unwrap().modified().unwrap(),
        modified
    );
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn a_file_omp_already_wrote_under_the_hash_is_reused() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = png_bytes(4, 3);
    let omp_copy = dir.path().join(hash_of(&bytes));
    std::fs::write(&omp_copy, &bytes).unwrap();
    assert_eq!(save_blob_in(dir.path(), &bytes), Some(omp_copy));
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

#[test]
fn bytes_that_are_not_an_image_are_not_saved() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(save_blob_in(dir.path(), b"plain text, not an image"), None);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn bytes_over_the_input_cap_are_not_saved() {
    let dir = tempfile::tempdir().unwrap();
    let mut bytes = png_bytes(4, 3);
    bytes.resize(MAX_IMAGE_INPUT_BYTES as usize + 1, 0);
    assert_eq!(save_blob_in(dir.path(), &bytes), None);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn a_folder_planted_under_the_hash_name_is_never_written_through() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = png_bytes(4, 3);
    std::fs::create_dir(dir.path().join(format!("{}.png", hash_of(&bytes)))).unwrap();
    assert_eq!(save_blob_in(dir.path(), &bytes), None);
}

#[test]
fn a_saved_blob_reads_back_through_the_store_reader_path_rules() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = png_bytes(8, 8);
    let path = save_blob_in(dir.path(), &bytes).unwrap();
    let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
    assert!(is_blob_hash(&stem));
}
