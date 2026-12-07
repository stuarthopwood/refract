//! The pinned PocketTTS model (ADR 0023): one release archive, the files it must hold, and the
//! default reply voice fetched beside it.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use serde::Deserialize;

use super::manifest::{is_lower_hex_sha256, is_safe_relative_path, Manifest, ManifestFile};

const PINNED_JSON: &str = include_str!("manifest_tts.json");

static PINNED: LazyLock<TtsManifest> = LazyLock::new(|| {
    TtsManifest::parse(PINNED_JSON).expect("the compiled-in text-to-speech manifest is valid")
});

/// One file fetched from a commit- or release-pinned URL and checked against its SHA-256.
#[derive(Debug, Clone, Deserialize)]
pub struct PinnedFile {
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TtsManifest {
    pub version: u32,
    pub archive: PinnedFile,
    /// The single top-level folder inside the archive; every entry must sit under it.
    pub folder: String,
    pub files: Vec<ManifestFile>,
    /// The voice spoken when the user has not chosen a clip; installed beside the weights.
    pub voice: PinnedFile,
}

impl TtsManifest {
    pub fn pinned() -> &'static TtsManifest {
        &PINNED
    }

    pub fn parse(json: &str) -> Result<TtsManifest, String> {
        let manifest: TtsManifest = serde_json::from_str(json)
            .map_err(|err| format!("invalid text-to-speech manifest: {err}"))?;
        if !is_safe_relative_path(&manifest.folder) || manifest.folder.contains('/') {
            return Err(format!("unsafe archive folder \"{}\"", manifest.folder));
        }
        if !is_lower_hex_sha256(&manifest.archive.sha256) {
            return Err("bad SHA-256 for the archive".to_owned());
        }
        if !is_lower_hex_sha256(&manifest.voice.sha256) {
            return Err("bad SHA-256 for the default voice".to_owned());
        }
        archive_name(&manifest.archive.url)
            .filter(|_| manifest.archive.url.starts_with("https://"))
            .ok_or_else(|| format!("bad archive URL \"{}\"", manifest.archive.url))?;
        voice_name(&manifest.voice.url)
            .filter(|_| manifest.voice.url.starts_with("https://"))
            .ok_or_else(|| format!("bad default voice URL \"{}\"", manifest.voice.url))?;
        manifest.files_manifest().validate()?;
        Ok(manifest)
    }

    /// Everything the model folder must hold once installed: the weights and the default voice.
    pub fn files_manifest(&self) -> Manifest {
        let mut files = self.files.clone();
        files.push(self.voice_file());
        Manifest {
            version: self.version,
            base_url: self.archive.url.clone(),
            files,
        }
    }

    /// Only the files the archive unpacks, so a missing voice never re-fetches the weights.
    pub fn weights_manifest(&self) -> Manifest {
        Manifest {
            version: self.version,
            base_url: self.archive.url.clone(),
            files: self.files.clone(),
        }
    }

    /// The archive as a one-file manifest, so the speech-to-text downloader fetches it unchanged.
    pub fn archive_manifest(&self) -> Manifest {
        one_file_manifest(self.version, &self.archive)
    }

    /// The default voice as a one-file manifest for the same downloader.
    pub fn voice_manifest(&self) -> Manifest {
        one_file_manifest(self.version, &self.voice)
    }

    /// Where the installed default voice lives inside the model folder.
    pub fn default_voice_path(&self, model_dir: &Path) -> PathBuf {
        model_dir.join(&self.voice_file().path)
    }

    fn voice_file(&self) -> ManifestFile {
        one_file_manifest(self.version, &self.voice).files.remove(0)
    }

    pub fn total_bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }
}

fn one_file_manifest(version: u32, pinned: &PinnedFile) -> Manifest {
    let (base_url, name) = pinned.url.rsplit_once('/').expect("parse checked the URL");
    Manifest {
        version,
        base_url: base_url.to_owned(),
        files: vec![ManifestFile {
            path: name.to_owned(),
            bytes: pinned.bytes,
            sha256: pinned.sha256.clone(),
        }],
    }
}

fn archive_name(url: &str) -> Option<&str> {
    let name = url.rsplit_once('/')?.1;
    (is_safe_relative_path(name) && name.ends_with(".tar.bz2")).then_some(name)
}

fn voice_name(url: &str) -> Option<&str> {
    let name = url.rsplit_once('/')?.1;
    (is_safe_relative_path(name) && name.ends_with(".wav")).then_some(name)
}

#[cfg(test)]
#[path = "manifest_tts.test.rs"]
mod tests;
