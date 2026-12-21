// User character packs (#2514, spec 152): untrusted folders in `<data dir>/characters/`, validated before the renderer sees them.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::avatar::manifest::AvatarManifest;

/// Folders after this many are not read.
pub const MAX_PACKS: usize = 50;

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

/// Scans the characters folder on every call; a missing folder is an empty scan.
pub fn scan(_data_dir: &Path, _bundled_ids: &[&str]) -> PackScan {
    PackScan::default()
}

/// Re-validates one pack and returns frame `frame_key` as a `data:image/png;base64,` URL.
pub fn read_frame_data_url(
    _data_dir: &Path,
    _bundled_ids: &[&str],
    _id: &str,
    _frame_key: &str,
) -> Result<String, FrameError> {
    Err(FrameError::NotFound)
}

#[cfg(test)]
#[path = "character_packs.test.rs"]
mod tests;
