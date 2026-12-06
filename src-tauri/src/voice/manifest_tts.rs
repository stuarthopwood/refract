//! The pinned PocketTTS model (ADR 0023): one release archive, and the files it must hold.

use std::sync::LazyLock;

use serde::Deserialize;

use super::manifest::{is_lower_hex_sha256, is_safe_relative_path, Manifest, ManifestFile};

const PINNED_JSON: &str = include_str!("manifest_tts.json");

static PINNED: LazyLock<TtsManifest> = LazyLock::new(|| {
    TtsManifest::parse(PINNED_JSON).expect("the compiled-in text-to-speech manifest is valid")
});

#[derive(Debug, Clone, Deserialize)]
pub struct ArchiveFile {
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TtsManifest {
    pub version: u32,
    pub archive: ArchiveFile,
    /// The single top-level folder inside the archive; every entry must sit under it.
    pub folder: String,
    pub files: Vec<ManifestFile>,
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
        manifest.files_manifest().validate()?;
        archive_name(&manifest.archive.url)
            .filter(|_| manifest.archive.url.starts_with("https://"))
            .ok_or_else(|| format!("bad archive URL \"{}\"", manifest.archive.url))?;
        Ok(manifest)
    }

    /// The model files as the status check and the verifier see them.
    pub fn files_manifest(&self) -> Manifest {
        Manifest {
            version: self.version,
            base_url: self.archive.url.clone(),
            files: self.files.clone(),
        }
    }

    /// The archive as a one-file manifest, so the speech-to-text downloader fetches it unchanged.
    pub fn archive_manifest(&self) -> Manifest {
        let (base_url, name) = self
            .archive
            .url
            .rsplit_once('/')
            .expect("parse checked the archive URL");
        Manifest {
            version: self.version,
            base_url: base_url.to_owned(),
            files: vec![ManifestFile {
                path: name.to_owned(),
                bytes: self.archive.bytes,
                sha256: self.archive.sha256.clone(),
            }],
        }
    }

    pub fn total_bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }
}

fn archive_name(url: &str) -> Option<&str> {
    let name = url.rsplit_once('/')?.1;
    (is_safe_relative_path(name) && name.ends_with(".tar.bz2")).then_some(name)
}

#[cfg(test)]
#[path = "manifest_tts.test.rs"]
mod tests;
