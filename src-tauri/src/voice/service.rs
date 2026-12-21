//! What the voice IPC handlers share: the recording manager, the model download and the status
//! the renderer sees (#2500). Handlers stay thin; everything with state lives here.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::events::{
    VOICE_DOWNLOAD_PROGRESS, VOICE_ERROR, VOICE_GEMINI_ERROR, VOICE_OUTCOME, VOICE_STATE,
    VOICE_TRANSCRIPT,
};
use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::watch;

use super::cloud_usage::{CloudUsage, RecorderCloudUsage};
use super::download::{free_space_bytes, DownloadError, Downloader, Progress};
use super::error::VoiceError;
use super::events::{EventSink, RecordingInfo, VoiceEvent};
use super::gemini::live::sidecar_audio::SidecarPort;
use super::manager::VoiceManager;
use super::manifest::Manifest;
use super::model_dir;
use super::service_tts::{initial_view, Tts, TtsParts, TtsStatus, TtsView};
use super::spawn::ClosureSpawner;
use super::usage_sink::{LocalUsage, RecorderUsage};

/// Sends one renderer event; the caller holds no `AppHandle`, so tests capture instead.
pub type Emit = Arc<dyn Fn(&'static str, Value) + Send + Sync>;

pub type ProgressFn = Box<dyn FnMut(Progress) + Send>;
pub type DownloadFuture = Pin<Box<dyn Future<Output = Result<(), DownloadError>> + Send>>;
/// Fetches the manifest's files into a folder; swapped out so tests need no network.
pub type DownloadFn = Arc<
    dyn Fn(PathBuf, Arc<Manifest>, Arc<AtomicBool>, ProgressFn) -> DownloadFuture + Send + Sync,
>;

/// The code and message a failed request hands the IPC layer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServiceError {
    pub code: &'static str,
    pub message: String,
}

impl ServiceError {
    pub(super) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl From<VoiceError> for ServiceError {
    fn from(err: VoiceError) -> Self {
        Self::new(err.code(), err.to_string())
    }
}

impl From<DownloadError> for ServiceError {
    fn from(err: DownloadError) -> Self {
        Self::new(err.code(), err.to_string())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelState {
    Missing,
    Downloading,
    /// Text-to-speech only: the archive is whole and its files are being unpacked and checked.
    Verifying,
    Ready,
    Corrupt,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub model: ModelState,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub recording: Option<RecordingInfo>,
    pub tts: TtsStatus,
}

/// The part of the status that is not about the recording.
#[derive(Debug, Clone, Copy)]
pub(super) struct ModelStatus {
    pub(super) model: ModelState,
    downloaded_bytes: u64,
    total_bytes: u64,
    free_bytes: u64,
}

impl ModelStatus {
    fn with(self, recording: Option<RecordingInfo>, tts: TtsStatus) -> VoiceStatus {
        VoiceStatus {
            model: self.model,
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            free_bytes: self.free_bytes,
            recording,
            tts,
        }
    }
}

pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Turns the manager's events into renderer events. `voice:state` reuses the last model status
/// instead of touching the disk, because the manager calls the sink while holding its lock.
struct Sink {
    emit: Emit,
    model: Arc<Mutex<ModelStatus>>,
    tts: TtsView,
}

impl Sink {
    fn send(&self, name: &'static str, payload: Value) {
        (self.emit)(name, payload);
    }
}

impl EventSink for Sink {
    fn emit(&self, event: VoiceEvent) {
        match event {
            VoiceEvent::State(recording) => {
                let status = lock(&self.model).with(recording, lock(&self.tts).clone());
                self.send(VOICE_STATE, to_json(&status));
            }
            VoiceEvent::Transcript {
                session_id,
                text,
                audio_ms,
                infer_ms,
            } => self.send(
                VOICE_TRANSCRIPT,
                json!({ "sessionId": session_id, "text": text, "audioMs": audio_ms, "inferMs": infer_ms }),
            ),
            VoiceEvent::Outcome { session_id, kind } => self.send(
                VOICE_OUTCOME,
                json!({ "sessionId": session_id, "kind": kind }),
            ),
            VoiceEvent::Error { session_id, error } => self.send(
                VOICE_ERROR,
                json!({ "sessionId": session_id, "code": error.code(), "message": error.to_string() }),
            ),
            VoiceEvent::GeminiError {
                session_id,
                code,
                message,
            } => self.send(
                VOICE_GEMINI_ERROR,
                json!({ "sessionId": session_id, "mode": "dictation", "code": code, "message": message }),
            ),
        }
    }
}

fn to_json(value: &impl Serialize) -> Value {
    serde_json::to_value(value).expect("voice payloads are always JSON-serialisable")
}

#[derive(Debug, Clone)]
pub(super) struct Failure(pub(super) ServiceError);

type Finished = Option<Result<(), Failure>>;

pub(super) struct DownloadRun {
    pub(super) cancel: Arc<AtomicBool>,
    pub(super) progress: Progress,
    pub(super) finished: watch::Receiver<Option<Result<(), Failure>>>,
}

pub struct Parts {
    pub data_dir: PathBuf,
    pub manifest: Arc<Manifest>,
    pub emit: Emit,
    pub spawner: ClosureSpawner,
    pub download: DownloadFn,
    pub tts: TtsParts,
    /// Where local Dictation and Spoken replies are counted; `None` counts nothing.
    pub usage: Option<Arc<dyn LocalUsage>>,
    /// Where Gemini Dictation is counted; `None` counts nothing.
    pub cloud_usage: Option<Arc<dyn CloudUsage>>,
}

impl Parts {
    pub fn production(data_dir: PathBuf, emit: Emit, tts: TtsParts) -> Self {
        Self {
            data_dir,
            manifest: Arc::new(Manifest::pinned().clone()),
            emit,
            spawner: ClosureSpawner::process(),
            tts,
            usage: Some(Arc::new(RecorderUsage)),
            cloud_usage: Some(Arc::new(RecorderCloudUsage)),
            download: Arc::new(|dir, manifest, cancel, on_progress| {
                Box::pin(async move {
                    Downloader::new(dir)?
                        .download(&manifest, &cancel, on_progress)
                        .await
                })
            }),
        }
    }
}

/// The held Gemini voice list and the key generation it belongs to.
#[derive(Default)]
struct GeminiCatalog {
    generation: u64,
    names: Option<Vec<String>>,
}

pub struct VoiceService {
    data_dir: PathBuf,
    model_dir: PathBuf,
    manifest: Arc<Manifest>,
    pub(super) manager: VoiceManager<ClosureSpawner>,
    download_with: DownloadFn,
    model: Arc<Mutex<ModelStatus>>,
    emit: Emit,
    download: Mutex<Option<DownloadRun>>,
    /// Set while the model folder is being deleted, so nothing starts that would reopen the files.
    removing: AtomicBool,
    /// Voice names from the latest successful Gemini list, held in memory only (#3046).
    gemini_catalog: Mutex<GeminiCatalog>,
    pub(super) tts: Tts,
}

impl VoiceService {
    pub fn new(parts: Parts) -> Arc<Self> {
        let model_dir = model_dir(&parts.data_dir);
        let model = Arc::new(Mutex::new(disk_status(
            &parts.data_dir,
            &model_dir,
            &parts.manifest,
        )));
        let tts_view = initial_view(&parts.data_dir, &parts.tts);
        let sink = Sink {
            emit: Arc::clone(&parts.emit),
            model: Arc::clone(&model),
            tts: Arc::clone(&tts_view),
        };
        let mut manager = VoiceManager::new(parts.spawner, Arc::new(sink), model_dir.clone());
        if let Some(usage) = parts.usage {
            manager = manager.with_usage(usage);
        }
        if let Some(cloud_usage) = parts.cloud_usage {
            manager = manager.with_cloud_usage(cloud_usage);
        }
        let tts = Tts::new(
            &parts.data_dir,
            parts.tts,
            &manager,
            Arc::clone(&parts.emit),
            tts_view,
        );
        Arc::new(Self {
            manager,
            data_dir: parts.data_dir,
            model_dir,
            manifest: parts.manifest,
            emit: parts.emit,
            download_with: parts.download,
            model,
            download: Mutex::new(None),
            removing: AtomicBool::new(false),
            gemini_catalog: Mutex::new(GeminiCatalog::default()),
            tts,
        })
    }

    /// The running speech sidecar for a Gemini Live conversation, launched if needed.
    pub fn live_port(&self) -> Result<Arc<dyn SidecarPort>, VoiceError> {
        self.manager.live_port()
    }

    /// The voice names the last successful Gemini list returned; `None` until one has loaded.
    pub fn gemini_catalog(&self) -> Option<Vec<String>> {
        lock(&self.gemini_catalog).names.clone()
    }

    /// The generation a list fetch captures before it starts; see `set_gemini_catalog_if`.
    pub fn catalog_generation(&self) -> u64 {
        lock(&self.gemini_catalog).generation
    }

    /// Replaces the held list only if the key has not changed since `generation` was captured: a
    /// slow fetch under a replaced key must not overwrite the new key's list. Returns whether it
    /// was stored; a failed fetch never calls this, so the earlier list stays.
    pub fn set_gemini_catalog_if(&self, generation: u64, names: Vec<String>) -> bool {
        let mut held = lock(&self.gemini_catalog);
        if held.generation != generation {
            return false;
        }
        held.names = Some(names);
        true
    }

    /// Drops the held list and invalidates every fetch in flight; called when the key changes.
    pub fn reset_gemini_catalog(&self) {
        let mut held = lock(&self.gemini_catalog);
        held.generation += 1;
        held.names = None;
    }

    /// Reads the disk and manager state only; it never starts the sidecar.
    pub fn status(&self) -> VoiceStatus {
        let running = lock(&self.download).as_ref().map(|run| run.progress);
        let model = match running {
            Some(progress) => ModelStatus {
                model: ModelState::Downloading,
                downloaded_bytes: progress.downloaded_bytes,
                total_bytes: progress.total_bytes,
                free_bytes: free_bytes(&self.data_dir),
            },
            None => disk_status(&self.data_dir, &self.model_dir, &self.manifest),
        };
        *lock(&self.model) = model;
        model.with(self.manager.recording(), self.tts.status())
    }

    pub(super) fn send(&self, name: &'static str, payload: Value) {
        (self.emit)(name, payload);
    }

    pub(super) fn emit_status(&self) {
        self.send(VOICE_STATE, to_json(&self.status()));
    }

    /// Joins the download already running, or starts one that outlives this request.
    pub async fn download(self: &Arc<Self>) -> Result<VoiceStatus, ServiceError> {
        self.refuse_while_removing()?;
        let mut finished = self.join_or_start_download();
        let outcome = finished
            .wait_for(Option::is_some)
            .await
            .map_err(|_| ServiceError::new("internal", "the model download ended unexpectedly"))?
            .clone();
        match outcome {
            Some(Err(Failure(err))) => Err(err),
            _ => Ok(self.status()),
        }
    }

    fn join_or_start_download(self: &Arc<Self>) -> watch::Receiver<Finished> {
        let (cancel, sender, receiver) = {
            let mut slot = lock(&self.download);
            if let Some(run) = slot.as_ref() {
                return run.finished.clone();
            }
            let (sender, receiver) = watch::channel(None);
            let cancel = Arc::new(AtomicBool::new(false));
            *slot = Some(DownloadRun {
                cancel: Arc::clone(&cancel),
                progress: Progress {
                    downloaded_bytes: 0,
                    total_bytes: self.manifest.total_bytes(),
                },
                finished: receiver.clone(),
            });
            (cancel, sender, receiver)
        };
        self.emit_status();
        let service = Arc::clone(self);
        tokio::spawn(async move { service.run_download(cancel, sender).await });
        receiver
    }

    async fn run_download(
        self: Arc<Self>,
        cancel: Arc<AtomicBool>,
        sender: watch::Sender<Finished>,
    ) {
        // Frees the slot even if the download panics; otherwise every later request would join it.
        let slot = SlotGuard(&self.download);
        let reporter = Arc::clone(&self);
        let result = (self.download_with)(
            self.model_dir.clone(),
            Arc::clone(&self.manifest),
            cancel,
            Box::new(move |progress| reporter.report_progress(progress)),
        )
        .await;
        drop(slot);
        self.emit_status();
        let _ = sender.send(Some(result.map_err(|err| Failure(err.into()))));
    }

    fn report_progress(&self, progress: Progress) {
        if let Some(run) = lock(&self.download).as_mut() {
            run.progress = progress;
        }
        let (file, offset) = file_at(&self.manifest, progress.downloaded_bytes);
        self.send(
            VOICE_DOWNLOAD_PROGRESS,
            json!({
                "model": "stt",
                "file": file.path,
                "fileBytes": offset,
                "fileTotal": file.bytes,
                "downloadedBytes": progress.downloaded_bytes,
                "totalBytes": progress.total_bytes,
            }),
        );
    }

    /// Returns the receiver of the download that was told to stop, if one was running.
    fn cancel_running(&self) -> Option<watch::Receiver<Finished>> {
        let slot = lock(&self.download);
        let run = slot.as_ref()?;
        run.cancel.store(true, Ordering::Relaxed);
        Some(run.finished.clone())
    }

    pub fn cancel_download(&self) {
        self.cancel_running();
    }

    /// Deletes only the model folder. The sidecar is stopped first because it holds the weights open.
    pub async fn remove_model(&self) -> Result<VoiceStatus, ServiceError> {
        if self.removing.swap(true, Ordering::SeqCst) {
            return Err(removal_busy());
        }
        let _removing = RemovingGuard(&self.removing);
        self.refuse_while_recording()?;
        if let Some(mut finished) = self.cancel_running() {
            let _ = finished.wait_for(Option::is_some).await;
        }
        // A recording may have slipped in while the download wound down.
        self.refuse_while_recording()?;
        self.manager.shutdown();
        match tokio::fs::remove_dir_all(&self.model_dir).await {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => {
                return Err(ServiceError::new(
                    "internal",
                    format!("could not remove the speech model: {err}"),
                ));
            }
        }
        self.emit_status();
        Ok(self.status())
    }

    pub(super) fn refuse_while_recording(&self) -> Result<(), ServiceError> {
        if self.manager.recording().is_some() {
            return Err(ServiceError::new(
                "recording-active",
                "Finish the recording before removing the speech model",
            ));
        }
        Ok(())
    }

    fn refuse_while_removing(&self) -> Result<(), ServiceError> {
        if self.removing.load(Ordering::SeqCst) {
            return Err(removal_busy());
        }
        Ok(())
    }

    pub async fn start_recording(
        &self,
        session_id: String,
        enabled: bool,
    ) -> Result<(), ServiceError> {
        self.refuse_while_removing()?;
        if enabled && !super::model_files_present(&self.model_dir, &self.manifest) {
            return Err(VoiceError::ModelMissing(
                "Download the speech model before recording".to_owned(),
            )
            .into());
        }
        Ok(self.manager.start_recording(session_id, enabled).await?)
    }

    /// Starts a recording whose clip `transcribe` turns into text, so no local model is needed.
    pub async fn start_recording_cloud(
        &self,
        session_id: String,
        transcribe: super::cloud_dictation::CloudTranscribe,
        model: String,
    ) -> Result<(), super::sidecar::CloudAudioError> {
        self.manager
            .start_recording_cloud(session_id, transcribe, model)
            .await
    }

    pub async fn stop_recording(&self) {
        self.manager.stop_recording().await;
    }

    pub async fn cancel_recording(&self) {
        self.manager.cancel_recording().await;
    }

    /// For app exit: stops any download and kills the sidecar without waiting.
    pub fn shutdown(&self) {
        self.cancel_running();
        self.cancel_tts_running();
        self.manager.shutdown();
    }
}

fn removal_busy() -> ServiceError {
    ServiceError::new("busy", "The speech model is being removed")
}

/// Empties the download slot when dropped, on every exit including a panic.
pub(super) struct SlotGuard<'a>(pub(super) &'a Mutex<Option<DownloadRun>>);

impl Drop for SlotGuard<'_> {
    fn drop(&mut self) {
        lock(self.0).take();
    }
}

/// Lifts the removal state when `remove_model` ends, however it ends.
pub(super) struct RemovingGuard<'a>(pub(super) &'a AtomicBool);

impl Drop for RemovingGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub(super) fn free_bytes(data_dir: &Path) -> u64 {
    free_space_bytes(data_dir).unwrap_or(0)
}

/// `corrupt` when a file's size differs from the manifest; `missing` when files are absent and none is wrong.
pub(super) fn disk_status(data_dir: &Path, model_dir: &Path, manifest: &Manifest) -> ModelStatus {
    let (mut have, mut absent, mut wrong) = (0u64, false, false);
    for file in &manifest.files {
        match std::fs::metadata(model_dir.join(&file.path)) {
            Ok(meta) if meta.len() == file.bytes => have += file.bytes,
            Ok(_) => wrong = true,
            Err(_) => absent = true,
        }
    }
    let model = if wrong {
        ModelState::Corrupt
    } else if absent {
        ModelState::Missing
    } else {
        ModelState::Ready
    };
    ModelStatus {
        model,
        downloaded_bytes: have,
        total_bytes: manifest.total_bytes(),
        free_bytes: free_bytes(data_dir),
    }
}

/// The file a cumulative byte count falls in (files download in manifest order), and how far into it.
fn file_at(manifest: &Manifest, downloaded: u64) -> (&super::manifest::ManifestFile, u64) {
    let mut start = 0u64;
    for file in &manifest.files {
        if downloaded < start + file.bytes {
            return (file, downloaded - start);
        }
        start += file.bytes;
    }
    let last = manifest
        .files
        .last()
        .expect("a manifest always lists at least one file");
    (last, last.bytes)
}

#[cfg(test)]
#[path = "service.test.rs"]
mod tests;
