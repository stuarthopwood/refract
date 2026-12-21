// User character packs (#2514, spec 152): untrusted folders in `<data dir>/characters/`, validated before the renderer sees them.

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

/// Folders after this many are not read.
pub const MAX_PACKS: usize = 50;

const MAX_ID_CHARS: usize = 40;
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_FRAME_BYTES: u64 = 2 * 1024 * 1024;
const MANIFEST_FILE: &str = "manifest.json";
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

fn is_valid_id(id: &str) -> bool {
    matches!(id.chars().next(), Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit())
        && id.len() <= MAX_ID_CHARS
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// At most `limit` bytes from the start; the caller compares the length to its own cap.
fn read_prefix(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    File::open(path)?.take(limit).read_to_end(&mut out)?;
    Ok(out)
}

/// The size is judged from `symlink_metadata` so an oversized file is never opened.
fn check_file(path: &Path, limit: u64, label: &str) -> Result<(), String> {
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
        return Err(format!("larger than {label}"));
    }
    Ok(())
}

fn check_png_header(bytes: &[u8]) -> Result<(), String> {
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
    check_file(&path, MAX_MANIFEST_BYTES, "64 KiB")?;
    let bytes = read_prefix(&path, MAX_MANIFEST_BYTES + 1).map_err(|_| "cannot be read")?;
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("larger than 64 KiB".to_string());
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| "is not UTF-8 text")?;
    let manifest = AvatarManifest::from_json_str(text).map_err(|err| describe_json_error(&err))?;
    manifest.validate().map_err(|err| err.to_string())?;
    Ok(manifest)
}

fn frame_key_name(key: AvatarFrameKey) -> String {
    serde_json::to_value(key)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// Every rule for one folder; the first failure rejects the whole pack.
fn validate_pack(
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
    if bundled_ids.iter().any(|bundled| *bundled == folder) {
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
    for (key, file) in &manifest.frames {
        let name = frame_key_name(*key);
        if *file != format!("{name}.png") {
            return Err(rejected(
                folder,
                Some(MANIFEST_FILE),
                format!("frame `{name}` must be named {name}.png"),
            ));
        }
    }
    for file in manifest.frames.values() {
        let path = dir.join(file);
        check_file(&path, MAX_FRAME_BYTES, "2 MiB").map_err(|r| rejected(folder, Some(file), r))?;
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

/// Scans the characters folder on every call; a missing folder is an empty scan.
pub fn scan(data_dir: &Path, bundled_ids: &[&str]) -> PackScan {
    let mut out = PackScan::default();
    let root = characters_dir(data_dir);
    let Ok(entries) = fs::read_dir(&root) else {
        return out;
    };
    // A link counts as a folder so it earns a rejected row instead of vanishing.
    let mut folders: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .metadata()
                .is_ok_and(|meta| meta.is_dir() || is_reparse_point(&meta))
        })
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    folders.sort();
    for folder in folders.iter().take(MAX_PACKS) {
        match validate_pack(&root, folder, bundled_ids) {
            Ok(pack) => out.packs.push(pack),
            Err(row) => out.rejected.push(row),
        }
    }
    if let Some(first_unread) = folders.get(MAX_PACKS) {
        out.rejected.push(rejected(
            first_unread,
            None,
            format!("only the first {MAX_PACKS} character folders are read"),
        ));
    }
    out
}

/// Re-validates one pack and returns frame `frame_key` as a `data:image/png;base64,` URL.
pub fn read_frame_data_url(
    data_dir: &Path,
    bundled_ids: &[&str],
    id: &str,
    frame_key: &str,
) -> Result<String, FrameError> {
    if !is_valid_id(id) {
        return Err(FrameError::NotFound);
    }
    let key: AvatarFrameKey = serde_json::from_value(serde_json::Value::String(frame_key.into()))
        .map_err(|_| FrameError::NotFound)?;
    let root = characters_dir(data_dir);
    if fs::symlink_metadata(root.join(id)).is_err() {
        return Err(FrameError::NotFound);
    }
    let pack = validate_pack(&root, id, bundled_ids).map_err(|row| {
        FrameError::Invalid(match row.file {
            Some(file) => format!("{file}: {}", row.reason),
            None => row.reason,
        })
    })?;
    let Some(file) = pack.manifest.frames.get(&key) else {
        return Err(FrameError::NotFound);
    };
    let invalid = |reason: &str| FrameError::Invalid(format!("{file}: {reason}"));
    // The pack was just validated, but the file can change in between, so the bytes are judged again.
    let bytes = read_prefix(&pack.dir.join(file), MAX_FRAME_BYTES + 1)
        .map_err(|_| invalid("cannot be read"))?;
    if bytes.len() as u64 > MAX_FRAME_BYTES {
        return Err(invalid("larger than 2 MiB"));
    }
    check_png_header(&bytes).map_err(|reason| invalid(&reason))?;
    Ok(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

#[cfg(test)]
#[path = "character_packs.test.rs"]
mod tests;
