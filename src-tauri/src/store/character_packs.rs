// User character packs: untrusted folders in `<data dir>/characters/`, validated before the renderer sees them.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Serialize;
use serde_json::error::Category;

use crate::avatar::emotion::AvatarFrameKey;
use crate::avatar::manifest::AvatarManifest;
use crate::scratch::is_reparse_point;
use crate::store::settings::personal_agent_character::is_valid_id;

/// Folders after this many are not read.
pub const MAX_PACKS: usize = 50;

pub(crate) const MAX_ID_CHARS: usize = 40;
/// More entries than this in the characters folder and the whole catalogue is refused.
pub(crate) const MAX_ENTRIES: usize = 1000;
const LINKED_ROOT: &str = "the characters folder is a link and was not read";
const TOO_MANY_ENTRIES: &str = "the characters folder has too many entries (the limit is 1000)";
pub(crate) const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
pub(crate) const MAX_FRAME_BYTES: u64 = 2 * 1024 * 1024;
pub(crate) const MANIFEST_FILE: &str = "manifest.json";
const FRAME_SIDE: u32 = 512;
/// Signature (8) + IHDR length (4) + type (4) + width (4) + height (4).
const PNG_HEADER_LEN: usize = 24;
const PNG_SIGNATURE: [u8; 8] = *b"\x89PNG\r\n\x1a\n";

/// A pack that passed every rule.
#[derive(Debug, Clone)]
pub struct UserPack {
    pub id: String,
    pub manifest: AvatarManifest,
    pub dir: PathBuf,
}

/// A pack folder that failed a rule; `reason` names the rule, never file contents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RejectedPack {
    pub folder: String,
    pub file: Option<String>,
    pub reason: String,
}

/// Every valid pack (by folder name) and every rejected folder.
#[derive(Debug, Default)]
pub struct PackScan {
    pub packs: Vec<UserPack>,
    pub rejected: Vec<RejectedPack>,
}

/// Why a frame cannot be served.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FrameError {
    NotFound,
    Invalid(String),
}

/// `<data_dir>/characters`.
pub fn characters_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("characters")
}

fn rejected(folder: &str, file: Option<&str>, reason: impl Into<String>) -> RejectedPack {
    RejectedPack {
        folder: folder.to_string(),
        file: file.map(str::to_string),
        reason: reason.into(),
    }
}

/// At most `limit` bytes from the start; the caller compares the length to its own cap.
/// The swap between a caller's `check_file` and this open is an accepted risk: the path is fixed,
/// the read is capped and the header is judged again.
fn read_prefix(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    File::open(path)?.take(limit).read_to_end(&mut out)?;
    Ok(out)
}

/// Whole MiB or KiB for the limits, which are all exact multiples.
pub(crate) fn format_bytes(bytes: u64) -> String {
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

/// The size is judged from `symlink_metadata` so an oversized file is never opened.
fn check_file(path: &Path, limit: u64) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|err| {
        if err.kind() == io::ErrorKind::NotFound {
            "missing".to_string()
        } else {
            "cannot be read".to_string()
        }
    })?;
    if is_reparse_point(&meta) {
        return Err("is a link, which Refract never follows".to_string());
    }
    if !meta.is_file() {
        return Err("is not a regular file".to_string());
    }
    if meta.len() > limit {
        return Err(format!("larger than {}", format_bytes(limit)));
    }
    Ok(())
}

/// The PNG signature and a 512 by 512 IHDR; only the first 24 bytes are read.
pub(crate) fn check_png_header(bytes: &[u8]) -> Result<(), String> {
    let Some(h) = bytes.get(..PNG_HEADER_LEN) else {
        return Err("not a PNG image".to_string());
    };
    if h[..8] != PNG_SIGNATURE || h[8..12] != 13u32.to_be_bytes() || &h[12..16] != b"IHDR" {
        return Err("not a PNG image".to_string());
    }
    let width = u32::from_be_bytes([h[16], h[17], h[18], h[19]]);
    let height = u32::from_be_bytes([h[20], h[21], h[22], h[23]]);
    if width != FRAME_SIDE || height != FRAME_SIDE {
        return Err(format!("not {FRAME_SIDE} by {FRAME_SIDE} pixels"));
    }
    Ok(())
}

/// Describes where a JSON error is, never what the file said.
fn describe_json_error(err: &serde_json::Error) -> String {
    let what = match err.classify() {
        Category::Data => "has an unknown field or an invalid value",
        Category::Eof => "ends too early",
        Category::Io | Category::Syntax => "is not valid JSON",
    };
    format!("{what} (line {}, column {})", err.line(), err.column())
}

fn read_manifest(dir: &Path) -> Result<AvatarManifest, String> {
    let path = dir.join(MANIFEST_FILE);
    check_file(&path, MAX_MANIFEST_BYTES)?;
    let bytes = read_prefix(&path, MAX_MANIFEST_BYTES + 1).map_err(|_| "cannot be read")?;
    parse_manifest(&bytes)
}

/// The manifest rules on bytes already read (at most `MAX_MANIFEST_BYTES + 1` of them).
pub(crate) fn parse_manifest(bytes: &[u8]) -> Result<AvatarManifest, String> {
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(format!("larger than {}", format_bytes(MAX_MANIFEST_BYTES)));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "is not UTF-8 text")?;
    let manifest = AvatarManifest::from_json_str(text).map_err(|err| describe_json_error(&err))?;
    manifest.validate().map_err(|err| err.to_string())?;
    Ok(manifest)
}

/// Each frame file must carry its key's fixed name, so a pack never names a path of its own.
pub(crate) fn check_frame_names(manifest: &AvatarManifest) -> Result<(), String> {
    for (key, file) in &manifest.frames {
        let name = key.file_name();
        if *file != name {
            return Err(format!("frame `{}` must be named {name}", key.as_str()));
        }
    }
    Ok(())
}

/// Every rule for one folder; the first failure rejects the whole pack.
pub(crate) fn validate_pack(
    root: &Path,
    folder: &str,
    bundled_ids: &[&str],
) -> Result<UserPack, RejectedPack> {
    if !is_valid_id(folder) {
        return Err(rejected(
            folder,
            None,
            format!(
                "the folder name must be 1 to {MAX_ID_CHARS} lowercase letters, digits or dashes, starting with a letter or digit"
            ),
        ));
    }
    if bundled_ids.contains(&folder) {
        return Err(rejected(
            folder,
            None,
            "the id is already used by a bundled character",
        ));
    }
    let dir = root.join(folder);
    match fs::symlink_metadata(&dir) {
        Ok(meta) if is_reparse_point(&meta) => {
            return Err(rejected(
                folder,
                None,
                "the folder is a link, which Refract never follows",
            ));
        }
        Ok(meta) if meta.is_dir() => {}
        _ => return Err(rejected(folder, None, "not a folder")),
    }
    let manifest = read_manifest(&dir).map_err(|r| rejected(folder, Some(MANIFEST_FILE), r))?;
    if manifest.id != folder {
        return Err(rejected(
            folder,
            Some(MANIFEST_FILE),
            "the id must equal the folder name",
        ));
    }
    check_frame_names(&manifest).map_err(|r| rejected(folder, Some(MANIFEST_FILE), r))?;
    for file in manifest.frames.values() {
        let path = dir.join(file);
        check_file(&path, MAX_FRAME_BYTES).map_err(|r| rejected(folder, Some(file), r))?;
        let header = read_prefix(&path, PNG_HEADER_LEN as u64)
            .map_err(|_| rejected(folder, Some(file), "cannot be read"))?;
        check_png_header(&header).map_err(|r| rejected(folder, Some(file), r))?;
    }
    Ok(UserPack {
        id: folder.to_string(),
        manifest,
        dir,
    })
}

/// The folders under the characters folder, links included so each earns a rejected row.
pub(crate) enum Listing {
    Folders(Vec<String>),
    TooManyEntries,
}

enum Root {
    Absent,
    Linked,
    Folder,
}

fn classify_root(root: &Path) -> Root {
    match fs::symlink_metadata(root) {
        Ok(meta) if is_reparse_point(&meta) => Root::Linked,
        Ok(meta) if meta.is_dir() => Root::Folder,
        _ => Root::Absent,
    }
}

/// Every entry of `root`, or `None` past `MAX_ENTRIES`; the scan and the import count with this one rule.
pub(crate) fn bounded_entries(root: &Path) -> io::Result<Option<Vec<io::Result<fs::DirEntry>>>> {
    let mut out = Vec::new();
    for entry in fs::read_dir(root)? {
        if out.len() >= MAX_ENTRIES {
            return Ok(None);
        }
        out.push(entry);
    }
    Ok(Some(out))
}

/// Sorted folder names. `read_dir` order is not fixed, so a partial listing would change which
/// packs are served; more than `MAX_ENTRIES` entries of any kind is refused whole.
pub(crate) fn list_folders(root: &Path) -> Listing {
    let entries = match bounded_entries(root) {
        Ok(Some(entries)) => entries,
        Ok(None) => return Listing::TooManyEntries,
        Err(_) => return Listing::Folders(Vec::new()),
    };
    let mut folders = Vec::new();
    for entry in entries.into_iter().flatten() {
        if entry
            .metadata()
            .is_ok_and(|meta| meta.is_dir() || is_reparse_point(&meta))
        {
            folders.push(entry.file_name().to_string_lossy().into_owned());
        }
    }
    folders.sort();
    Listing::Folders(folders)
}

/// Scans the characters folder on every call; a missing folder is an empty scan.
pub fn scan(data_dir: &Path, bundled_ids: &[&str]) -> PackScan {
    let mut out = PackScan::default();
    let root = characters_dir(data_dir);
    match classify_root(&root) {
        Root::Absent => return out,
        Root::Linked => {
            out.rejected.push(rejected("", None, LINKED_ROOT));
            return out;
        }
        Root::Folder => {}
    }
    let folders = match list_folders(&root) {
        Listing::Folders(folders) => folders,
        Listing::TooManyEntries => {
            out.rejected.push(rejected("", None, TOO_MANY_ENTRIES));
            return out;
        }
    };
    for folder in folders.iter().take(MAX_PACKS) {
        match validate_pack(&root, folder, bundled_ids) {
            Ok(pack) => out.packs.push(pack),
            Err(row) => out.rejected.push(row),
        }
    }
    let unread = folders.len().saturating_sub(MAX_PACKS);
    if unread > 0 {
        let (noun, verb) = if unread == 1 {
            ("folder", "was")
        } else {
            ("folders", "were")
        };
        out.rejected.push(rejected(
            "",
            None,
            format!("{unread} more character {noun} {verb} not read; the limit is {MAX_PACKS}"),
        ));
    }
    out
}

/// Validates the one folder `id`; it is `NotFound` unless it is among the first `MAX_PACKS`
/// folder names, so it agrees with `scan`.
pub fn load(data_dir: &Path, bundled_ids: &[&str], id: &str) -> Result<UserPack, FrameError> {
    if !is_valid_id(id) {
        return Err(FrameError::NotFound);
    }
    let root = characters_dir(data_dir);
    match classify_root(&root) {
        Root::Absent => return Err(FrameError::NotFound),
        Root::Linked => return Err(FrameError::Invalid(LINKED_ROOT.to_string())),
        Root::Folder => {}
    }
    let folders = match list_folders(&root) {
        Listing::Folders(folders) => folders,
        Listing::TooManyEntries => return Err(FrameError::Invalid(TOO_MANY_ENTRIES.to_string())),
    };
    if !folders.iter().take(MAX_PACKS).any(|folder| folder == id) {
        return Err(FrameError::NotFound);
    }
    validate_pack(&root, id, bundled_ids).map_err(|row| {
        FrameError::Invalid(match row.file {
            Some(file) => format!("{file}: {}", row.reason),
            None => row.reason,
        })
    })
}

/// Re-validates one pack and returns frame `key` as a `data:image/png;base64,` URL.
pub fn read_frame_data_url(
    data_dir: &Path,
    bundled_ids: &[&str],
    id: &str,
    key: AvatarFrameKey,
) -> Result<String, FrameError> {
    let pack = load(data_dir, bundled_ids, id)?;
    let Some(file) = pack.manifest.frames.get(&key) else {
        return Err(FrameError::NotFound);
    };
    let invalid = |reason: &str| FrameError::Invalid(format!("{file}: {reason}"));
    // The pack was just validated, but the file can change in between, so the bytes are judged again.
    let bytes = read_prefix(&pack.dir.join(file), MAX_FRAME_BYTES + 1)
        .map_err(|_| invalid("cannot be read"))?;
    if bytes.len() as u64 > MAX_FRAME_BYTES {
        return Err(invalid(&format!(
            "larger than {}",
            format_bytes(MAX_FRAME_BYTES)
        )));
    }
    check_png_header(&bytes).map_err(|reason| invalid(&reason))?;
    Ok(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

#[cfg(test)]
#[path = "character_packs.test.rs"]
mod tests;

#[cfg(test)]
#[path = "character_packs_bytes.test.rs"]
mod bytes_tests;

#[cfg(test)]
#[path = "character_limits.test.rs"]
mod limits_tests;
