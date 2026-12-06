//! Resumable, verified download of the speech-model files (ADR 0022).
//!
//! Each file streams to `<name>.part`, is hashed, then renamed into place, so a file under its
//! final name always verified. A dropped connection or a cancel keeps the `.part` for the next run.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{CONTENT_RANGE, LOCATION, RANGE, USER_AGENT};
use reqwest::{Client, Response, StatusCode, Url};
use tokio::io::AsyncWriteExt;
use tokio::time::Instant;

use super::manifest::{Manifest, ManifestFile};
use crate::updates::checksum::{checksum_matches, hex_digest_file};
use crate::updates::dependency_install_http::allowlisted_client;

/// Refuse to start a download with less free space than this (the model is about 801 MB).
pub const MIN_FREE_BYTES: u64 = 1 << 30;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(500);
const MAX_REDIRECTS: u32 = 5;

pub type FreeSpaceFn = Arc<dyn Fn(&Path) -> io::Result<u64> + Send + Sync>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum DownloadError {
    #[error("only {free_bytes} bytes are free; the speech model needs at least 1 GiB")]
    InsufficientSpace { free_bytes: u64 },
    #[error("\"{path}\" did not match its published checksum and was deleted")]
    ModelCorrupt { path: String },
    #[error("download failed: {0}")]
    Network(String),
    #[error("download cancelled")]
    Cancelled,
    #[error("{0}")]
    Internal(String),
}

impl DownloadError {
    /// The `VoiceErrorCode` the renderer sees.
    pub fn code(&self) -> &'static str {
        match self {
            DownloadError::InsufficientSpace { .. } => "insufficient-space",
            DownloadError::ModelCorrupt { .. } => "model_corrupt",
            DownloadError::Network(_) => "network",
            DownloadError::Cancelled => "cancelled",
            DownloadError::Internal(_) => "internal",
        }
    }
}

fn internal(err: impl std::fmt::Display) -> DownloadError {
    DownloadError::Internal(err.to_string())
}

fn network(err: impl std::fmt::Display) -> DownloadError {
    DownloadError::Network(err.to_string())
}

/// Free bytes available to this user on the drive holding `path`.
pub fn free_space_bytes(path: &Path) -> io::Result<u64> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let mut free = 0u64;
    // SAFETY: `free` outlives the call and the directory name is a valid NUL-terminated HSTRING.
    unsafe {
        GetDiskFreeSpaceExW(
            &HSTRING::from(path.as_os_str()),
            Some(&raw mut free),
            None,
            None,
        )
    }
    .map_err(io::Error::other)?;
    Ok(free)
}

/// Throttles progress callbacks; the first and the final report always go out.
struct Reporter<F> {
    total: u64,
    done: u64,
    last: Option<Instant>,
    interval: Duration,
    callback: F,
}

impl<F: FnMut(Progress)> Reporter<F> {
    fn emit(&mut self) {
        self.last = Some(Instant::now());
        (self.callback)(Progress {
            downloaded_bytes: self.done,
            total_bytes: self.total,
        });
    }

    fn add(&mut self, bytes: u64) {
        self.done += bytes;
        if self.last.is_none_or(|at| at.elapsed() >= self.interval) {
            self.emit();
        }
    }
}

pub struct Downloader {
    client: Client,
    dir: PathBuf,
    free_space: FreeSpaceFn,
    min_free_bytes: u64,
    progress_interval: Duration,
}

impl Downloader {
    pub fn new(dir: PathBuf) -> Result<Self, DownloadError> {
        Ok(Self {
            client: allowlisted_client().map_err(DownloadError::Internal)?,
            dir,
            free_space: Arc::new(free_space_bytes),
            min_free_bytes: MIN_FREE_BYTES,
            progress_interval: PROGRESS_INTERVAL,
        })
    }

    /// Overrides the free-space gate (the speech model needs 1 GiB, the voice model far less).
    pub fn with_min_free_bytes(mut self, bytes: u64) -> Self {
        self.min_free_bytes = bytes;
        self
    }

    #[cfg(test)]
    pub(super) fn with_free_space(mut self, free_space: FreeSpaceFn) -> Self {
        self.free_space = free_space;
        self
    }

    /// Fetches every manifest file that is not already on disk and verified. Safe to call again
    /// after any error: finished files are skipped and partial ones resume.
    pub async fn download(
        &self,
        manifest: &Manifest,
        cancel: &AtomicBool,
        on_progress: impl FnMut(Progress),
    ) -> Result<(), DownloadError> {
        tokio::fs::create_dir_all(&self.dir)
            .await
            .map_err(internal)?;
        let mut report = Reporter {
            total: manifest.total_bytes(),
            done: 0,
            last: None,
            interval: self.progress_interval,
            callback: on_progress,
        };

        let mut pending = Vec::new();
        for file in &manifest.files {
            check_cancel(cancel)?;
            if self.already_verified(file).await? {
                report.done += file.bytes;
            } else {
                pending.push(file);
            }
        }
        if pending.is_empty() {
            report.emit();
            return Ok(());
        }

        let free_bytes = (self.free_space)(&self.dir).map_err(internal)?;
        if free_bytes < self.min_free_bytes {
            return Err(DownloadError::InsufficientSpace { free_bytes });
        }
        for file in &pending {
            report.done += self.resume_offset(file).await?;
        }
        report.emit();

        for file in pending {
            self.fetch(manifest, file, cancel, &mut report).await?;
        }
        report.emit();
        Ok(())
    }

    async fn already_verified(&self, file: &ManifestFile) -> Result<bool, DownloadError> {
        let target = self.dir.join(&file.path);
        let Ok(meta) = tokio::fs::metadata(&target).await else {
            return Ok(false);
        };
        if meta.len() == file.bytes {
            let actual = hex_digest_file(&target).await.map_err(internal)?;
            if checksum_matches(&actual, &file.sha256) {
                return Ok(true);
            }
        }
        // Not what the manifest names, so it must not sit under the final name.
        tokio::fs::remove_file(&target).await.map_err(internal)?;
        Ok(false)
    }

    /// Bytes already in `<name>.part`; a part longer than the file can never be a prefix, so it goes.
    async fn resume_offset(&self, file: &ManifestFile) -> Result<u64, DownloadError> {
        let part = part_path(&self.dir.join(&file.path));
        let Ok(meta) = tokio::fs::metadata(&part).await else {
            return Ok(0);
        };
        if meta.len() > file.bytes {
            tokio::fs::remove_file(&part).await.map_err(internal)?;
            return Ok(0);
        }
        Ok(meta.len())
    }

    async fn fetch<F: FnMut(Progress)>(
        &self,
        manifest: &Manifest,
        file: &ManifestFile,
        cancel: &AtomicBool,
        report: &mut Reporter<F>,
    ) -> Result<(), DownloadError> {
        let target = self.dir.join(&file.path);
        let part = part_path(&target);
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent).await.map_err(internal)?;
        }
        let mut written = self.resume_offset(file).await?;

        if written < file.bytes {
            let url = manifest.url_for(file);
            let mut response = self.get(&url, written).await?;
            if response.status() == StatusCode::RANGE_NOT_SATISFIABLE {
                // The part and the server disagree about the file; start it over.
                tokio::fs::remove_file(&part).await.map_err(internal)?;
                report.done -= written;
                written = 0;
                response = self.get(&url, 0).await?;
            }
            let resumed = response.status() == StatusCode::PARTIAL_CONTENT
                && content_range_starts_at(&response, written);
            if !resumed && written > 0 {
                // A server that ignores `Range` sends the whole file again.
                report.done -= written;
                written = 0;
            }
            written =
                stream_to_part(&part, response, resumed, written, file, cancel, report).await?;
            if written < file.bytes {
                return Err(network("the connection ended before the file was complete"));
            }
        }

        let actual = hex_digest_file(&part).await.map_err(internal)?;
        if written != file.bytes || !checksum_matches(&actual, &file.sha256) {
            tokio::fs::remove_file(&part).await.map_err(internal)?;
            return Err(DownloadError::ModelCorrupt {
                path: file.path.clone(),
            });
        }
        tokio::fs::rename(&part, &target).await.map_err(internal)
    }

    /// GETs `url` from byte `offset`, following redirects by hand: the pinned origin is trusted,
    /// and any other hop must be https (Hugging Face serves weights from a CDN host).
    async fn get(&self, url: &str, offset: u64) -> Result<Response, DownloadError> {
        let origin = Url::parse(url).map_err(internal)?;
        let mut current = origin.clone();
        for _ in 0..=MAX_REDIRECTS {
            let mut request = self
                .client
                .get(current.clone())
                .header(USER_AGENT, "refract-voice-model");
            if offset > 0 {
                request = request.header(RANGE, format!("bytes={offset}-"));
            }
            let response = request.send().await.map_err(network)?;
            let status = response.status();
            if status.is_redirection() {
                let location = response
                    .headers()
                    .get(LOCATION)
                    .and_then(|value| value.to_str().ok())
                    .ok_or_else(|| network("redirect with no Location header"))?;
                let next = current.join(location).map_err(network)?;
                if next.scheme() != "https" && next.origin() != origin.origin() {
                    return Err(network("redirected to an insecure URL"));
                }
                current = next;
                continue;
            }
            return match status {
                StatusCode::OK | StatusCode::PARTIAL_CONTENT => Ok(response),
                // The caller restarts the file when its part is not a prefix of the server's.
                StatusCode::RANGE_NOT_SATISFIABLE if offset > 0 => Ok(response),
                other => Err(network(format!("HTTP {other}"))),
            };
        }
        Err(network("too many redirects"))
    }
}

/// Streams the body into `part`, never past `file.bytes` in total: a server sending more than the
/// manifest names is wrong or hostile, and the `.part` must not grow to fill the disk.
async fn stream_to_part<F: FnMut(Progress)>(
    part: &Path,
    mut response: Response,
    resumed: bool,
    mut written: u64,
    file: &ManifestFile,
    cancel: &AtomicBool,
    report: &mut Reporter<F>,
) -> Result<u64, DownloadError> {
    let mut options = tokio::fs::OpenOptions::new();
    options.create(true);
    if resumed {
        options.append(true);
    } else {
        options.write(true).truncate(true);
    }
    let mut out = options.open(part).await.map_err(internal)?;
    let outcome = loop {
        if cancel.load(Ordering::Relaxed) {
            break Err(DownloadError::Cancelled);
        }
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if written + chunk.len() as u64 > file.bytes {
                    break Err(DownloadError::ModelCorrupt {
                        path: file.path.clone(),
                    });
                }
                if let Err(err) = out.write_all(&chunk).await {
                    break Err(internal(err));
                }
                written += chunk.len() as u64;
                report.add(chunk.len() as u64);
            }
            Ok(None) => break Ok(written),
            Err(err) => break Err(network(err)),
        }
    };
    // Whatever arrived stays in the `.part` so the next run resumes after it.
    out.flush().await.map_err(internal)?;
    if matches!(outcome, Err(DownloadError::ModelCorrupt { .. })) {
        // An oversized body can never be a prefix of the real file.
        drop(out);
        tokio::fs::remove_file(part).await.map_err(internal)?;
    }
    outcome
}

fn check_cancel(cancel: &AtomicBool) -> Result<(), DownloadError> {
    if cancel.load(Ordering::Relaxed) {
        return Err(DownloadError::Cancelled);
    }
    Ok(())
}

fn part_path(target: &Path) -> PathBuf {
    let mut name = target.as_os_str().to_owned();
    name.push(".part");
    PathBuf::from(name)
}

/// True when a 206 reply starts at the offset we asked for; anything else is not safe to append.
fn content_range_starts_at(response: &Response, offset: u64) -> bool {
    response
        .headers()
        .get(CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with(&format!("bytes {offset}-")))
}

#[cfg(test)]
#[path = "download.test.rs"]
mod tests;
