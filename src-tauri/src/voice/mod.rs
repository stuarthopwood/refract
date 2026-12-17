//! Local speech-to-text (#2500, ADR 0022): the model files the app downloads and the sidecar that runs them.

use std::path::{Path, PathBuf};

pub mod clip;
pub mod cloud_dictation;
pub mod cloud_speak;
pub mod cloud_usage;
pub mod download;
pub mod download_tts;
pub mod error;
pub mod events;
pub mod extract;
pub mod gemini;
pub mod idle;
pub mod manager;
pub mod manager_live;
pub mod manifest;
pub mod manifest_tts;
mod pump;
pub mod service;
pub mod service_tts;
pub mod sidecar;
pub mod spawn;
pub mod speak;
#[cfg(test)]
pub(crate) mod test_support;
pub mod usage_sink;

/// Where the verified model files live, outside the install directory so an update never touches them.
pub fn model_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("voice").join("fluid-speech-pro")
}

/// Where the verified PocketTTS files live, beside (never inside) the speech-to-text model.
pub fn tts_model_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("voice").join("pockettts")
}

/// Where the reply-voice clip lives; removing the model never touches it.
pub fn reference_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("voice").join("reference")
}

/// The one stored copy of the reply-voice clip.
pub fn reference_clip_path(data_dir: &Path) -> PathBuf {
    reference_dir(data_dir).join("voice.wav")
}

/// The clip PocketTTS imitates: the user's own clip wins; otherwise the downloaded default voice.
pub fn reply_voice<'a>(user_clip: &'a Path, default_voice: &'a Path) -> &'a Path {
    if user_clip.is_file() {
        user_clip
    } else {
        default_voice
    }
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
