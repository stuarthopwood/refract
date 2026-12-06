//! Downloads and installs the PocketTTS model (ADR 0023): the speech-to-text `Downloader` fetches
//! the one archive (resume, SHA-256, cancel), then `extract` unpacks and verifies its files.

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use super::download::{DownloadError, Downloader, Progress};
use super::extract::{extract_model, ExtractError};
use super::manifest_tts::TtsManifest;
use super::model_files_present;

/// The archive is about 98 MB and unpacks to about 198 MB; this leaves room for both.
pub const MIN_FREE_BYTES: u64 = 300 * 1024 * 1024;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum TtsDownloadError {
    #[error(transparent)]
    Download(DownloadError),
    /// The archive or a file in it did not match the manifest; everything of it was deleted.
    #[error("the voice model did not match its published checksum and was deleted: {0}")]
    Corrupt(String),
    #[error("{0}")]
    Internal(String),
}

impl TtsDownloadError {
    /// The `VoiceErrorCode` the renderer sees.
    pub fn code(&self) -> &'static str {
        match self {
            TtsDownloadError::Download(DownloadError::ModelCorrupt { .. })
            | TtsDownloadError::Corrupt(_) => "tts_model_corrupt",
            TtsDownloadError::Download(other) => other.code(),
            TtsDownloadError::Internal(_) => "internal",
        }
    }
}

/// Where the archive and its `.part` wait: beside the model folder, so removing the model or the
/// speech-to-text model never touches it.
pub fn staging_dir(model_dir: &Path) -> PathBuf {
    let mut name = model_dir.as_os_str().to_owned();
    name.push("-download");
    PathBuf::from(name)
}

/// A downloader for the archive with the 300 MB gate.
pub fn downloader(model_dir: &Path) -> Result<Downloader, TtsDownloadError> {
    Downloader::new(staging_dir(model_dir))
        .map(|downloader| downloader.with_min_free_bytes(MIN_FREE_BYTES))
        .map_err(TtsDownloadError::Download)
}

/// Brings `model_dir` to the verified state. Safe to call again after any error: a finished
/// archive is not fetched twice and a partial one resumes.
pub async fn install(
    downloader: &Downloader,
    manifest: &TtsManifest,
    model_dir: &Path,
    cancel: &AtomicBool,
    on_progress: impl FnMut(Progress),
) -> Result<(), TtsDownloadError> {
    if model_files_present(model_dir, &manifest.files_manifest()) {
        return Ok(());
    }
    let archive_manifest = manifest.archive_manifest();
    downloader
        .download(&archive_manifest, cancel, on_progress)
        .await
        .map_err(|err| match err {
            DownloadError::ModelCorrupt { path } => TtsDownloadError::Corrupt(path),
            other => TtsDownloadError::Download(other),
        })?;

    let staging = staging_dir(model_dir);
    let archive = staging.join(&archive_manifest.files[0].path);
    let (unpack_from, unpack_manifest, unpack_to) =
        (archive.clone(), manifest.clone(), model_dir.to_path_buf());
    let outcome = tokio::task::spawn_blocking(move || {
        extract_model(&unpack_from, &unpack_manifest, &unpack_to)
    })
    .await
    .map_err(|err| TtsDownloadError::Internal(err.to_string()))?;
    match outcome {
        Ok(()) => {
            // The archive is only a carrier; keeping 98 MB beside the weights helps no one.
            let _ = std::fs::remove_file(&archive);
            let _ = std::fs::remove_dir(&staging);
            Ok(())
        }
        Err(ExtractError::Corrupt(message)) => {
            // A bad archive must be fetched again, not unpacked again.
            let _ = std::fs::remove_file(&archive);
            Err(TtsDownloadError::Corrupt(message))
        }
        Err(ExtractError::Internal(message)) => Err(TtsDownloadError::Internal(message)),
    }
}

/// Deletes the model folder and any staged archive; the reply-voice clip is elsewhere and stays.
pub fn remove(model_dir: &Path) -> std::io::Result<()> {
    for dir in [model_dir.to_path_buf(), staging_dir(model_dir)] {
        if dir.exists() {
            std::fs::remove_dir_all(dir)?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "download_tts.test.rs"]
mod tests;
