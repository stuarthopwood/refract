use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;

use super::{ImportError, PackBytes};
use crate::scratch::is_reparse_point;
use crate::store::character_packs::{
    check_frame_names, format_bytes, parse_manifest, MANIFEST_FILE, MAX_FRAME_BYTES,
    MAX_MANIFEST_BYTES,
};

enum Fault {
    Missing,
    NotRegular,
    TooLarge,
    Io,
}

/// Reads a pack from a folder by opening only `manifest.json` and the frames it names, so a
/// folder holding anything else (or a huge number of entries) costs nothing.
pub(super) fn read_folder(path: &Path) -> Result<PackBytes, ImportError> {
    check_root(path)?;

    let manifest_raw = match read_regular(&path.join(MANIFEST_FILE), MAX_MANIFEST_BYTES) {
        Ok(bytes) => bytes,
        Err(Fault::Missing | Fault::NotRegular) => {
            return Err(ImportError::NotAPack(format!("{MANIFEST_FILE} is missing")))
        }
        Err(Fault::TooLarge) => {
            return Err(ImportError::TooLarge(format!(
                "{MANIFEST_FILE} is larger than {}",
                format_bytes(MAX_MANIFEST_BYTES)
            )))
        }
        Err(Fault::Io) => {
            return Err(ImportError::Unreadable(format!(
                "{MANIFEST_FILE} cannot be read"
            )))
        }
    };
    let manifest = parse_manifest(&manifest_raw)
        .map_err(|why| ImportError::NotAPack(format!("{MANIFEST_FILE} {why}")))?;
    check_frame_names(&manifest).map_err(ImportError::Invalid)?;

    let mut frames = Vec::with_capacity(manifest.frames.len());
    for file in manifest.frames.values() {
        let bytes =
            read_regular(&path.join(file), MAX_FRAME_BYTES).map_err(|fault| match fault {
                Fault::Missing => ImportError::Invalid(format!("frame {file} is missing")),
                Fault::NotRegular => {
                    ImportError::Invalid(format!("frame {file} is not a regular file"))
                }
                Fault::TooLarge => ImportError::TooLarge(format!(
                    "frame {file} is larger than {}",
                    format_bytes(MAX_FRAME_BYTES)
                )),
                Fault::Io => ImportError::Unreadable(format!("frame {file} cannot be read")),
            })?;
        frames.push((file.to_string(), bytes));
    }

    Ok(PackBytes {
        manifest,
        manifest_raw,
        frames,
    })
}

fn check_root(path: &Path) -> Result<(), ImportError> {
    let meta = fs::symlink_metadata(path).map_err(|err| {
        log::warn!("cannot inspect the chosen character folder: {err}");
        ImportError::Unreadable("the chosen folder cannot be read".to_string())
    })?;
    if is_reparse_point(&meta) {
        return Err(ImportError::Invalid(
            "the chosen folder is a link and was not read".to_string(),
        ));
    }
    if !meta.is_dir() {
        return Err(ImportError::NotAPack(
            "the chosen path is not a folder".to_string(),
        ));
    }
    Ok(())
}

/// A regular, non-link file read to EOF at most `cap` bytes. The path check gives a clean refusal;
/// on Windows the open itself never follows a reparse point and the opened handle is checked, so a
/// link swapped in after the check is refused. Elsewhere (no `libc` dependency for `O_NOFOLLOW`)
/// only the handle's file type is re-checked, so a swap in that window is not closed.
fn read_regular(path: &Path, cap: u64) -> Result<Vec<u8>, Fault> {
    let meta = fs::symlink_metadata(path).map_err(fault_of)?;
    if is_reparse_point(&meta) || !meta.is_file() {
        return Err(Fault::NotRegular);
    }
    let file = open_without_following(path).map_err(fault_of)?;
    let opened = file.metadata().map_err(fault_of)?;
    if is_reparse_point(&opened) || !opened.is_file() {
        return Err(Fault::NotRegular);
    }
    let mut bytes = Vec::new();
    file.take(cap + 1)
        .read_to_end(&mut bytes)
        .map_err(fault_of)?;
    if bytes.len() as u64 > cap {
        return Err(Fault::TooLarge);
    }
    Ok(bytes)
}

#[cfg(windows)]
fn open_without_following(path: &Path) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
}

#[cfg(not(windows))]
fn open_without_following(path: &Path) -> io::Result<File> {
    File::open(path)
}

fn fault_of(err: io::Error) -> Fault {
    if err.kind() == io::ErrorKind::NotFound {
        return Fault::Missing;
    }
    log::warn!("cannot read a character pack file: {err}");
    Fault::Io
}

#[cfg(test)]
#[path = "folder_reader.test.rs"]
mod tests;
