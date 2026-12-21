use std::collections::{HashMap, HashSet};
use std::fmt::Display;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use zip::result::ZipError;
use zip::{CompressionMethod, ZipArchive};

use super::{ImportError, PackBytes};
use crate::store::character_packs::{
    check_frame_names, parse_manifest, MANIFEST_FILE, MAX_FRAME_BYTES, MAX_MANIFEST_BYTES,
};

pub(crate) const MAX_ARCHIVE_BYTES: u64 = 20 * 1024 * 1024;
/// The manifest, six frames and at most one folder entry.
pub(crate) const MAX_ZIP_ENTRIES: usize = 8;

type Archive = ZipArchive<BufReader<File>>;

struct Entry {
    name: String,
    is_dir: bool,
}

/// Reads a character pack out of a zip held in memory only; no entry name ever reaches the disk.
pub(super) fn read_zip(path: &Path) -> Result<PackBytes, ImportError> {
    let file = File::open(path).map_err(|err| unreadable(&err))?;
    let meta = file.metadata().map_err(|err| unreadable(&err))?;
    if !meta.is_file() {
        return Err(unreadable(&"the chosen path is not a file"));
    }
    if meta.len() > MAX_ARCHIVE_BYTES {
        return Err(ImportError::TooLarge(format!(
            "the zip is larger than {}",
            format_bytes(MAX_ARCHIVE_BYTES)
        )));
    }
    let mut archive = ZipArchive::new(BufReader::new(file)).map_err(zip_failure)?;
    // Cheapest refusals first: validation below walks every entry.
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(ImportError::Invalid(format!(
            "the zip holds more than {MAX_ZIP_ENTRIES} entries"
        )));
    }
    if archive.has_duplicate_names() {
        return Err(duplicate_name());
    }
    archive.validate_header_consistency().map_err(zip_failure)?;
    let entries = scan_entries(&mut archive)?;
    let files = top_level_files(&entries)?;

    let Some(&(manifest_index, _)) = files.iter().find(|(_, leaf)| *leaf == MANIFEST_FILE) else {
        return Err(ImportError::NotAPack(format!(
            "the zip has no {MANIFEST_FILE} at its top level"
        )));
    };
    let manifest_raw = read_capped(
        &mut archive,
        manifest_index,
        MAX_MANIFEST_BYTES,
        format!(
            "{MANIFEST_FILE} is larger than {}",
            format_bytes(MAX_MANIFEST_BYTES)
        ),
    )?;
    let manifest = parse_manifest(&manifest_raw)
        .map_err(|reason| ImportError::NotAPack(format!("{MANIFEST_FILE} {reason}")))?;
    check_frame_names(&manifest).map_err(ImportError::Invalid)?;

    for (_, leaf) in files.iter().filter(|(_, leaf)| *leaf != MANIFEST_FILE) {
        if !manifest.frames.values().any(|file| file.as_str() == *leaf) {
            return Err(ImportError::Invalid(
                "the zip holds a file that is not one of the pack's frames".to_string(),
            ));
        }
    }
    let mut read: HashMap<&str, Vec<u8>> = HashMap::new();
    for &(index, leaf) in files.iter().filter(|(_, leaf)| *leaf != MANIFEST_FILE) {
        let bytes = read_capped(
            &mut archive,
            index,
            MAX_FRAME_BYTES,
            format!("a frame is larger than {}", format_bytes(MAX_FRAME_BYTES)),
        )?;
        read.insert(leaf, bytes);
    }

    let mut frames = Vec::with_capacity(manifest.frames.len());
    for file in manifest.frames.values() {
        let Some(bytes) = read.remove(file.as_str()) else {
            return Err(ImportError::Invalid(format!("frame {file} is missing")));
        };
        frames.push((file.clone(), bytes));
    }
    Ok(PackBytes {
        manifest,
        manifest_raw,
        frames,
    })
}

/// Entry metadata only (`by_index_raw` neither decrypts nor inflates), so an encrypted or
/// oddly compressed entry is refused here instead of failing mid-read.
fn scan_entries(archive: &mut Archive) -> Result<Vec<Entry>, ImportError> {
    let mut seen = HashSet::new();
    let mut entries = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let file = archive.by_index_raw(index).map_err(zip_failure)?;
        if file.encrypted() {
            return Err(unsupported());
        }
        if file.is_symlink() {
            return Err(ImportError::Invalid(
                "the zip holds a link, which Refract never follows".to_string(),
            ));
        }
        if !matches!(
            file.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) {
            return Err(unsupported());
        }
        let name = file
            .name()
            .map_err(|_| ImportError::Invalid("an entry name is not valid text".to_string()))?
            .into_owned();
        if !is_plain_relative(&name) {
            return Err(ImportError::Invalid(
                "an entry name is not a plain relative path".to_string(),
            ));
        }
        if !seen.insert(name.clone()) {
            return Err(duplicate_name());
        }
        entries.push(Entry {
            name,
            is_dir: file.is_dir(),
        });
    }
    Ok(entries)
}

/// No empty, `.` or `..` segment, no leading `/`, drive colon, backslash or NUL.
fn is_plain_relative(name: &str) -> bool {
    let body = name.strip_suffix('/').unwrap_or(name);
    !name.contains(['\\', ':', '\0'])
        && body
            .split('/')
            .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

/// The files (entry index, name under the one optional top folder) of the archive.
fn top_level_files(entries: &[Entry]) -> Result<Vec<(usize, &str)>, ImportError> {
    let mut dirs = entries.iter().filter(|entry| entry.is_dir);
    let dir = dirs.next();
    if dirs.next().is_some() {
        return Err(ImportError::Invalid(
            "the zip holds more than one folder entry".to_string(),
        ));
    }
    let first_file = entries.iter().find(|entry| !entry.is_dir);
    let prefix = match (dir, first_file) {
        (Some(dir), _) => {
            let single_segment = dir.name.strip_suffix('/').is_some_and(|n| !n.contains('/'));
            if !single_segment {
                return Err(ImportError::Invalid(
                    "the zip's folder entry is not a single top folder".to_string(),
                ));
            }
            dir.name.as_str()
        }
        (None, Some(file)) => file.name.find('/').map_or("", |at| &file.name[..=at]),
        (None, None) => "",
    };

    let mut files = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate().filter(|(_, e)| !e.is_dir) {
        let Some(leaf) = entry.name.strip_prefix(prefix) else {
            return Err(ImportError::Invalid(
                "the zip has files outside its single top folder".to_string(),
            ));
        };
        if leaf.contains('/') {
            return Err(ImportError::Invalid(
                "the zip holds a file in a nested folder".to_string(),
            ));
        }
        files.push((index, leaf));
    }
    Ok(files)
}

/// Reads one entry to its end, never trusting the size the archive declares.
fn read_capped(
    archive: &mut Archive,
    index: usize,
    limit: u64,
    too_large: String,
) -> Result<Vec<u8>, ImportError> {
    let file = archive.by_index(index).map_err(zip_failure)?;
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| unreadable(&err))?;
    if bytes.len() as u64 > limit {
        return Err(ImportError::TooLarge(too_large));
    }
    Ok(bytes)
}

fn duplicate_name() -> ImportError {
    ImportError::Invalid("the zip holds the same entry name twice".to_string())
}

/// Whole MiB or KiB for the limits, which are all exact multiples.
fn format_bytes(bytes: u64) -> String {
    const KIB: u64 = 1024;
    const MIB: u64 = KIB * 1024;
    if bytes.is_multiple_of(MIB) {
        format!("{} MiB", bytes / MIB)
    } else if bytes.is_multiple_of(KIB) {
        format!("{} KiB", bytes / KIB)
    } else {
        format!("{bytes} bytes")
    }
}

fn unsupported() -> ImportError {
    ImportError::Unsupported(
        "the zip uses encryption or a compression method Refract does not read".to_string(),
    )
}

fn zip_failure(err: ZipError) -> ImportError {
    match err {
        ZipError::UnsupportedArchive { .. }
        | ZipError::CompressionMethodNotSupported { .. }
        | ZipError::InvalidPassword { .. } => {
            log::warn!("character zip uses an unsupported feature: {err}");
            unsupported()
        }
        other => unreadable(&other),
    }
}

/// The OS or library detail goes to the log; the error text names only the rule.
fn unreadable(detail: &dyn Display) -> ImportError {
    log::warn!("character zip could not be read: {detail}");
    ImportError::Unreadable("the zip could not be read".to_string())
}

#[cfg(test)]
#[path = "zip_reader.test.rs"]
mod tests;
