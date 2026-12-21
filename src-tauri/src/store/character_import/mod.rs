//! Imports one user character pack from a zip or folder the developer picked.

use std::path::{Path, PathBuf};

use crate::avatar::manifest::AvatarManifest;
use crate::store::character_packs::{check_png_header, MAX_ID_CHARS};
use crate::store::settings::personal_agent_character::is_valid_id;

mod folder_reader;
mod install;
mod zip_reader;

/// A pack read into memory: the manifest passed `parse_manifest` and `check_frame_names`.
pub(crate) struct PackBytes {
    pub manifest: AvatarManifest,
    pub manifest_raw: Vec<u8>,
    /// (frame file name from the manifest, bytes).
    pub frames: Vec<(String, Vec<u8>)>,
}

/// Why an import was refused; the payload never carries OS or pack-supplied text except the id.
#[derive(Debug, PartialEq)]
pub(crate) enum ImportError {
    Invalid(String),
    ExistsBuiltin(String),
    ExistsInstalled(String),
    ExistsRejected(String),
    Limit(String),
    FolderFull(String),
    TooLarge(String),
    Unsupported(String),
    NotAPack(String),
    Unreadable(String),
}

/// Where the pack comes from; the path is always one Rust's own picker returned.
pub(crate) enum ImportSource {
    Zip(PathBuf),
    Folder(PathBuf),
}

/// The installed pack, as the catalogue summary shows it.
#[derive(Debug, PartialEq)]
pub(crate) struct ImportedPack {
    pub id: String,
    pub name: String,
    pub short_name: String,
}

fn id_rule() -> String {
    format!("the id must be 1 to {MAX_ID_CHARS} lowercase letters, digits or dashes, starting with a letter or digit")
}

/// Reads, validates and installs one pack as `characters/<id>`; a refusal leaves `characters/` unchanged.
pub(crate) fn import_pack(
    data_dir: &Path,
    bundled_ids: &[&str],
    source: ImportSource,
) -> Result<ImportedPack, ImportError> {
    let pack = match source {
        ImportSource::Zip(path) => zip_reader::read_zip(&path)?,
        ImportSource::Folder(path) => folder_reader::read_folder(&path)?,
    };
    check_pack(&pack, bundled_ids)?;
    install::install(data_dir, bundled_ids, &pack)?;
    Ok(ImportedPack {
        id: pack.manifest.id,
        name: pack.manifest.name,
        short_name: pack.manifest.short_name,
    })
}

/// The rules that need no disk: they run before the import lock is taken.
fn check_pack(pack: &PackBytes, bundled_ids: &[&str]) -> Result<(), ImportError> {
    let id = pack.manifest.id.as_str();
    if !is_valid_id(id) {
        return Err(ImportError::Invalid(id_rule()));
    }
    if is_reserved_name(id) {
        return Err(ImportError::Invalid(format!(
            "{id} is a name Windows reserves for a device"
        )));
    }
    for file in pack.manifest.frames.values() {
        check_png_header(frame_bytes(pack, file)?)
            .map_err(|reason| ImportError::Invalid(format!("{file} is {reason}")))?;
    }
    if bundled_ids
        .iter()
        .any(|bundled| bundled.eq_ignore_ascii_case(id))
    {
        return Err(ImportError::ExistsBuiltin(id.to_string()));
    }
    Ok(())
}

/// Windows cannot create a folder with a device name (`con`, `com1`), so such a pack never installs.
fn is_reserved_name(id: &str) -> bool {
    matches!(id, "con" | "prn" | "aux" | "nul")
        || (id.len() == 4
            && (id.starts_with("com") || id.starts_with("lpt"))
            && id.as_bytes()[3].is_ascii_digit())
}

/// The bytes the reader returned for the manifest frame `file`.
fn frame_bytes<'a>(pack: &'a PackBytes, file: &str) -> Result<&'a [u8], ImportError> {
    pack.frames
        .iter()
        .find(|(name, _)| name == file)
        .map(|(_, bytes)| bytes.as_slice())
        .ok_or_else(|| ImportError::Invalid(format!("{file} is missing")))
}

#[cfg(test)]
#[path = "mod.test.rs"]
mod tests;
