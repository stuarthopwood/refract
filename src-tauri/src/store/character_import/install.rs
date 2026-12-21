//! Installs a validated pack: stage beside `characters/`, then one rename.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use uuid::Uuid;

use super::{frame_bytes, ImportError, PackBytes};
use crate::scratch::is_reparse_point;
use crate::store::character_packs::{
    bounded_entries, characters_dir, list_folders, validate_pack, Listing, MANIFEST_FILE,
    MAX_ENTRIES, MAX_PACKS,
};

const STAGING_PREFIX: &str = "character-import-";

/// Held from the sweep through the rename, so two imports never pass the limits for one slot.
static IMPORT_LOCK: Mutex<()> = Mutex::new(());

pub(super) fn install(
    data_dir: &Path,
    bundled_ids: &[&str],
    pack: &PackBytes,
) -> Result<(), ImportError> {
    let _lock = IMPORT_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let root = ensure_characters_dir(data_dir)?;
    sweep_stale_staging(data_dir);
    let id = pack.manifest.id.as_str();
    check_folders(&root, bundled_ids, id)?;
    let staging = Staging::create(data_dir)?;
    staging.write(MANIFEST_FILE, &pack.manifest_raw)?;
    for file in pack.manifest.frames.values() {
        staging.write(file, frame_bytes(pack, file)?)?;
    }
    check_entry_count(&root)?;
    let target = root.join(id);
    if fs::symlink_metadata(&target).is_ok() {
        return Err(ImportError::ExistsInstalled(id.to_string()));
    }
    fs::rename(&staging.0, &target).map_err(|err| {
        // A concurrent writer outside our lock may have taken the slot; any other failure is ours.
        if fs::symlink_metadata(&target).is_ok() {
            ImportError::ExistsInstalled(id.to_string())
        } else {
            unwritable(&err)
        }
    })
}

/// Same rule as the open-folder command: create the folder, but never through a link.
fn ensure_characters_dir(data_dir: &Path) -> Result<PathBuf, ImportError> {
    let root = characters_dir(data_dir);
    if fs::symlink_metadata(&root).is_ok_and(|meta| is_reparse_point(&meta)) {
        return Err(ImportError::Unreadable(
            "the characters folder is a link, which Refract never follows".to_string(),
        ));
    }
    fs::create_dir_all(&root).map_err(|err| unwritable(&err))?;
    Ok(root)
}

/// Removes staging left by a crash: only our exact name shape, and never a link.
fn sweep_stale_staging(data_dir: &Path) {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str().filter(|name| is_staging_name(name)) else {
            continue;
        };
        let path = data_dir.join(name);
        let plain_dir =
            fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_dir() && !is_reparse_point(&meta));
        if !plain_dir {
            continue;
        }
        if let Err(err) = fs::remove_dir_all(&path) {
            log::warn!("stale character import staging was not removed: {err}");
        }
    }
}

/// True only for the name `install` itself generates (`Uuid::new_v4().simple()`): the sweep
/// recursively deletes whatever this accepts, so lookalike hex, case and hyphenated forms are kept.
pub(super) fn is_staging_name(name: &str) -> bool {
    name.strip_prefix(STAGING_PREFIX).is_some_and(|suffix| {
        Uuid::try_parse(suffix).is_ok_and(|id| {
            id.get_version_num() == 4
                && id.get_variant() == uuid::Variant::RFC4122
                && id.simple().to_string() == suffix
        })
    })
}

/// Any folder named `id`, ignoring case, blocks the import; the scan's verdict picks the error.
fn check_folders(root: &Path, bundled_ids: &[&str], id: &str) -> Result<(), ImportError> {
    let folders = match list_folders(root) {
        Listing::Folders(folders) => folders,
        Listing::TooManyEntries => return Err(entries_limit()),
    };
    if let Some(folder) = folders
        .iter()
        .find(|folder| folder.eq_ignore_ascii_case(id))
    {
        return Err(match validate_pack(root, folder, bundled_ids) {
            Ok(_) => ImportError::ExistsInstalled(id.to_string()),
            Err(_) => ImportError::ExistsRejected(id.to_string()),
        });
    }
    if folders.len() >= MAX_PACKS {
        return Err(ImportError::Limit(format!(
            "the characters folder already holds {MAX_PACKS} folders"
        )));
    }
    Ok(())
}

/// The scan refuses the whole catalogue past `MAX_ENTRIES`, so one more entry would hide every pack.
fn check_entry_count(root: &Path) -> Result<(), ImportError> {
    match bounded_entries(root) {
        Ok(Some(entries)) if entries.len() < MAX_ENTRIES => Ok(()),
        Ok(_) => Err(entries_limit()),
        Err(err) => Err(unwritable(&err)),
    }
}

fn entries_limit() -> ImportError {
    ImportError::FolderFull(format!(
        "the characters folder already holds {MAX_ENTRIES} entries"
    ))
}

fn unwritable(err: &io::Error) -> ImportError {
    log::warn!("character import could not write the characters folder: {err}");
    ImportError::Unreadable("the characters folder could not be written".to_string())
}

/// The staging folder; dropping it removes whatever is left, so every refusal cleans up.
struct Staging(PathBuf);

impl Staging {
    fn create(data_dir: &Path) -> Result<Self, ImportError> {
        let path = data_dir.join(format!("{STAGING_PREFIX}{}", Uuid::new_v4().simple()));
        fs::create_dir(&path).map_err(|err| unwritable(&err))?;
        Ok(Self(path))
    }

    /// `file` is one of our fixed names, so it cannot leave the staging folder.
    fn write(&self, file: &str, bytes: &[u8]) -> Result<(), ImportError> {
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(self.0.join(file))
            .map_err(|err| unwritable(&err))?;
        out.write_all(bytes)
            .and_then(|()| out.sync_all())
            .map_err(|err| unwritable(&err))
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        match fs::remove_dir_all(&self.0) {
            Err(err) if err.kind() != io::ErrorKind::NotFound => {
                log::warn!("character import staging was not removed: {err}");
            }
            _ => {}
        }
    }
}
