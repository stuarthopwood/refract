//! Unpacks the PocketTTS archive (ADR 0023) without trusting it: only the names the manifest lists
//! are written, each is hashed as it streams out, and the folder appears only when all verify.
//! The published archive also carries sample clips, so other plain files and folders inside the
//! model folder are read past, within a byte budget, and never written.

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

use bzip2::read::BzDecoder;
use sha2::{Digest, Sha256};
use tar::{Archive, EntryType};

use super::manifest_tts::TtsManifest;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ExtractError {
    /// The archive holds something the manifest does not name, or a file that does not match it.
    #[error("{0}")]
    Corrupt(String),
    #[error("{0}")]
    Internal(String),
}

fn internal(err: impl std::fmt::Display) -> ExtractError {
    ExtractError::Internal(err.to_string())
}

fn corrupt(message: impl Into<String>) -> ExtractError {
    ExtractError::Corrupt(message.into())
}

/// Extracts `archive` into `<final_dir>.tmp`, verifies every manifest file, then renames the
/// folder to `final_dir`. Nothing is left behind on failure.
pub fn extract_model(
    archive: &Path,
    manifest: &TtsManifest,
    final_dir: &Path,
) -> Result<(), ExtractError> {
    let mut tmp_name = final_dir.as_os_str().to_owned();
    tmp_name.push(".tmp");
    let tmp = std::path::PathBuf::from(tmp_name);
    if tmp.exists() {
        std::fs::remove_dir_all(&tmp).map_err(internal)?;
    }
    std::fs::create_dir_all(&tmp).map_err(internal)?;

    let result = unpack(archive, manifest, &tmp).and_then(|()| install(&tmp, final_dir));
    if result.is_err() && tmp.exists() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    result
}

fn install(tmp: &Path, final_dir: &Path) -> Result<(), ExtractError> {
    if final_dir.exists() {
        std::fs::remove_dir_all(final_dir).map_err(internal)?;
    }
    std::fs::rename(tmp, final_dir).map_err(internal)
}

fn unpack(archive: &Path, manifest: &TtsManifest, tmp: &Path) -> Result<(), ExtractError> {
    let file = File::open(archive).map_err(internal)?;
    let mut tar = Archive::new(BzDecoder::new(file));
    let mut seen = vec![false; manifest.files.len()];
    let skip_budget = manifest
        .files
        .iter()
        .map(|file| file.bytes)
        .sum::<u64>()
        .saturating_mul(2);
    let mut skipped = 0u64;
    for entry in tar.entries().map_err(corrupt_io)? {
        let mut entry = entry.map_err(corrupt_io)?;
        let path = entry
            .path()
            .map_err(corrupt_io)?
            .to_string_lossy()
            .into_owned();
        let trimmed = path.trim_end_matches('/');
        let kind = entry.header().entry_type();
        match kind {
            EntryType::Directory if trimmed == manifest.folder => continue,
            EntryType::Regular | EntryType::Directory => {}
            other => {
                return Err(corrupt(format!(
                    "the archive holds a {other:?} entry (\"{trimmed}\"), which is not allowed"
                )))
            }
        }
        let name = inside_folder(trimmed, &manifest.folder)?;
        let index = match kind {
            EntryType::Regular => manifest.files.iter().position(|file| file.path == name),
            _ => None,
        };
        let Some(index) = index else {
            skipped += discard(&mut entry, skip_budget - skipped)?;
            if skipped > skip_budget {
                return Err(corrupt(
                    "the archive holds more extra data than the model allows",
                ));
            }
            continue;
        };
        if std::mem::replace(&mut seen[index], true) {
            return Err(corrupt(format!("\"{name}\" appears twice")));
        }
        let expected = &manifest.files[index];
        let (bytes, digest) = write_hashed(&mut entry, &tmp.join(name), expected.bytes)?;
        if bytes != expected.bytes || digest != expected.sha256 {
            return Err(corrupt(format!("\"{name}\" does not match its checksum")));
        }
    }
    if let Some(missing) = seen.iter().position(|seen| !seen) {
        return Err(corrupt(format!(
            "\"{}\" is missing from the archive",
            manifest.files[missing].path
        )));
    }
    Ok(())
}

/// Returns `path` relative to the model folder, refusing anything that could name a place
/// outside it once joined to a Windows path.
fn inside_folder<'a>(path: &'a str, folder: &str) -> Result<&'a str, ExtractError> {
    let outside = || corrupt(format!("\"{path}\" is outside the model folder"));
    let name = path
        .strip_prefix(folder)
        .and_then(|rest| rest.strip_prefix('/'))
        .ok_or_else(outside)?;
    let unsafe_part =
        |part: &str| part.is_empty() || part == "." || part == ".." || part.contains(['\\', ':']);
    if name.split('/').any(unsafe_part) {
        return Err(outside());
    }
    Ok(name)
}

/// Reads an unwanted entry to its end without keeping it; reads at most `limit + 1` bytes.
fn discard(from: &mut impl Read, limit: u64) -> Result<u64, ExtractError> {
    io::copy(&mut from.take(limit + 1), &mut io::sink()).map_err(corrupt_io)
}

fn corrupt_io(err: io::Error) -> ExtractError {
    corrupt(format!("the archive is unreadable: {err}"))
}

/// Streams `from` into `to`, reading at most `limit + 1` bytes so an oversized entry is caught
/// without filling the disk. Returns the bytes written and their lowercase SHA-256.
fn write_hashed(
    from: &mut impl Read,
    to: &Path,
    limit: u64,
) -> Result<(u64, String), ExtractError> {
    let mut out = File::create(to).map_err(internal)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    let mut total = 0u64;
    let mut capped = from.take(limit + 1);
    loop {
        let read = capped.read(&mut buffer).map_err(corrupt_io)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        io::Write::write_all(&mut out, &buffer[..read]).map_err(internal)?;
        total += read as u64;
    }
    Ok((total, format!("{:x}", hasher.finalize())))
}

#[cfg(test)]
#[path = "extract.test.rs"]
mod tests;
