//! Local speech-to-text (#2500, ADR 0022): the model files the app downloads and the sidecar that runs them.

use std::path::{Path, PathBuf};

pub mod download;
pub mod error;
pub mod events;
pub mod manager;
pub mod manifest;
pub mod service;
pub mod sidecar;
pub mod spawn;
#[cfg(test)]
pub(crate) mod test_support;

/// Where the verified model files live, outside the install directory so an update never touches them.
pub fn model_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("voice").join("fluid-speech-pro")
}

/// True when every manifest file is on disk at its full size. A cheap readiness check that does
/// not hash; the downloader hashes when it verifies.
pub fn model_files_present(dir: &Path, manifest: &manifest::Manifest) -> bool {
    manifest.files.iter().all(|file| {
        std::fs::metadata(dir.join(&file.path)).is_ok_and(|meta| meta.len() == file.bytes)
    })
}

#[cfg(test)]
#[path = "mod.test.rs"]
mod tests;
