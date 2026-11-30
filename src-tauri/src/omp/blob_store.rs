// The hash is the only input to the path, so a message can never steer the read outside the blob folder.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::images::{inspect_image_bytes, MAX_IMAGE_INPUT_BYTES};

const BLOB_PREFIX: &str = "blob:sha256:";
const EXTENSIONS: &[&str] = &["", ".png", ".jpg", ".jpeg", ".gif", ".webp"];

/// The hash inside a `blob:sha256:<hash>` reference, only when it is exactly 64 lowercase hex.
pub fn parse_blob_reference(data: &str) -> Option<&str> {
    let hash = data.strip_prefix(BLOB_PREFIX)?;
    is_blob_hash(hash).then_some(hash)
}

/// `^[0-9a-f]{64}$`.
pub fn is_blob_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// `REFRACT_OMP_BLOBS_DIR` relocates the store (scratch runs and tests); it must be absolute, as with
/// `REFRACT_OMP_SESSIONS_DIR`, so a relative value can never aim a write at the working directory.
fn blobs_dir() -> Option<PathBuf> {
    if let Some(raw) = std::env::var_os("REFRACT_OMP_BLOBS_DIR") {
        let path = PathBuf::from(raw);
        if path.is_absolute() {
            return Some(path);
        }
        log::warn!("REFRACT_OMP_BLOBS_DIR must be an absolute path, ignoring {path:?}");
    }
    Some(dirs::home_dir()?.join(".omp").join("agent").join("blobs"))
}

/// The bytes of the blob for `hash`, or `None` when it is malformed, missing, or over the cap.
pub fn read_blob(hash: &str) -> Option<Vec<u8>> {
    if !is_blob_hash(hash) {
        return None;
    }
    let dir = blobs_dir()?;
    for extension in EXTENSIONS {
        let path = dir.join(format!("{hash}{extension}"));
        // `symlink_metadata`: a link planted in the folder is never followed.
        let Ok(metadata) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > MAX_IMAGE_INPUT_BYTES {
            return None;
        }
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        File::open(&path)
            .ok()?
            .take(MAX_IMAGE_INPUT_BYTES + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        // Reject if the file grew past the cap between the stat and the read.
        if bytes.len() as u64 > MAX_IMAGE_INPUT_BYTES || inspect_image_bytes(&bytes).is_none() {
            return None;
        }
        return Some(bytes);
    }
    None
}

fn extension_for_mime(mime: &str) -> Option<&'static str> {
    match mime {
        "image/png" => Some(".png"),
        "image/jpeg" => Some(".jpg"),
        "image/gif" => Some(".gif"),
        "image/webp" => Some(".webp"),
        _ => None,
    }
}

/// Saves a validated image into the store as `<sha256><extension>` and returns its path (#431).
/// `None` when the bytes are not a supported image within the caps, or the file could not be written.
pub fn save_blob(bytes: &[u8]) -> Option<PathBuf> {
    save_blob_in(&blobs_dir()?, bytes)
}

// The name comes from the bytes alone (never the caller), so a clipboard or file name cannot steer the write.
pub(crate) fn save_blob_in(dir: &Path, bytes: &[u8]) -> Option<PathBuf> {
    let (mime, _, _) = inspect_image_bytes(bytes)?;
    let extension = extension_for_mime(mime)?;
    let hash = format!("{:x}", Sha256::digest(bytes));
    std::fs::create_dir_all(dir).ok()?;
    if let Some(existing) = existing_blob_path(dir, &hash) {
        return existing;
    }
    let path = dir.join(format!("{hash}{extension}"));
    // Written aside and renamed in, so a reader never sees a half-written blob under the hash name.
    let temp = dir.join(format!(".{hash}.{}.tmp", std::process::id()));
    let written = File::options()
        .write(true)
        .create_new(true)
        .open(&temp)
        .and_then(|mut file| file.write_all(bytes));
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
        return None;
    }
    if std::fs::rename(&temp, &path).is_err() {
        let _ = std::fs::remove_file(&temp);
        // Another send may have saved the same bytes between the check and the rename.
        return existing_blob_path(dir, &hash)?;
    }
    Some(path)
}

/// `Some(Some(path))` when a regular file already holds `hash` (OMP's own copy included), `Some(None)`
/// when something else sits under that name (a planted link or folder, never followed), `None` when absent.
fn existing_blob_path(dir: &Path, hash: &str) -> Option<Option<PathBuf>> {
    for extension in EXTENSIONS {
        let path = dir.join(format!("{hash}{extension}"));
        match std::fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() => return Some(Some(path)),
            Ok(_) => return Some(None),
            Err(_) => continue,
        }
    }
    None
}

#[cfg(test)]
#[path = "blob_store.test.rs"]
mod tests;
