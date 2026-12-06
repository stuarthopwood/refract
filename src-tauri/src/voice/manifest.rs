//! The pinned speech-model file list: relative path, size and SHA-256 of every file the sidecar needs.

use std::sync::LazyLock;

use serde::Deserialize;

const PINNED_JSON: &str = include_str!("manifest.json");

static PINNED: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::parse(PINNED_JSON).expect("the compiled-in voice manifest is valid")
});

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: u32,
    /// Files live at `<base_url>/<path>`; the commit is pinned in the URL, never `main`.
    pub base_url: String,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ManifestFile {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

impl Manifest {
    /// The manifest compiled into the app.
    pub fn pinned() -> &'static Manifest {
        &PINNED
    }

    /// Parses and validates; a path that could leave the model folder is rejected here, so no
    /// caller joins an unchecked path onto the destination.
    pub fn parse(json: &str) -> Result<Manifest, String> {
        let manifest: Manifest =
            serde_json::from_str(json).map_err(|err| format!("invalid voice manifest: {err}"))?;
        manifest.validate()?;
        Ok(manifest)
    }

    pub(super) fn validate(&self) -> Result<(), String> {
        for (index, file) in self.files.iter().enumerate() {
            if !is_safe_relative_path(&file.path) {
                return Err(format!("unsafe manifest path \"{}\"", file.path));
            }
            if !is_lower_hex_sha256(&file.sha256) {
                return Err(format!("bad SHA-256 for \"{}\"", file.path));
            }
            if manifest.files[..index]
                .iter()
                .any(|other| other.path == file.path)
            {
                return Err(format!("duplicate manifest path \"{}\"", file.path));
            }
        }
        Ok(())
    }

    pub fn total_bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }

    pub fn url_for(&self, file: &ManifestFile) -> String {
        format!("{}/{}", self.base_url.trim_end_matches('/'), file.path)
    }
}

pub(super) fn is_lower_hex_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub(super) fn is_safe_relative_path(path: &str) -> bool {
    if path.is_empty() || path.starts_with('/') || path.contains('\\') || path.contains(':') {
        return false;
    }
    path.split('/')
        .all(|part| !part.is_empty() && part != "." && part != "..")
}

#[cfg(test)]
#[path = "manifest.test.rs"]
mod tests;
