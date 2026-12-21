//! The spoken-replies half of the voice service (#2502): the text-to-speech model, the reply-voice
//! clip the status reports, and speech itself. Recording and the speech-to-text model stay in
//! `service.rs`; both halves share one sidecar through the manager.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::json;
use tokio::sync::watch;

use crate::events::{VOICE_DOWNLOAD_PROGRESS, VOICE_SPEAK_ERROR, VOICE_SPEAK_STATE};

use super::clip::ClipInfo;
use super::cloud_speak::CloudSpeaker;
use super::download::Progress;
use super::download_tts::{self, TtsDownloadError};
use super::events::{SpeakEvent, SpeakSink};
use super::manager::VoiceManager;
use super::manifest::Manifest;
use super::manifest_tts::TtsManifest;
use super::service::{
    disk_status, free_bytes, lock, DownloadRun, Emit, Failure, ModelState, ProgressFn,
    RemovingGuard, ServiceError, SlotGuard, VoiceService, VoiceStatus,
};
use super::spawn::ClosureSpawner;
use super::speak::{KindLookup, SpeakManager};
use super::{reference_clip_path, tts_model_dir};

pub type TtsDownloadFuture = Pin<Box<dyn Future<Output = Result<(), TtsDownloadError>> + Send>>;
/// Fetches and unpacks the text-to-speech model into a folder; swapped out so tests need no network.
pub type TtsDownloadFn = Arc<
    dyn Fn(PathBuf, Arc<TtsManifest>, Arc<AtomicBool>, ProgressFn) -> TtsDownloadFuture
        + Send
        + Sync,
>;

/// What the service needs beyond the speech-to-text parts.
pub struct TtsParts {
    pub manifest: Arc<TtsManifest>,
    pub download: TtsDownloadFn,
    /// Looks a session's kind up, so only the Personal Agent is spoken for.
    pub kinds: KindLookup,
}

impl TtsParts {
    pub fn production(kinds: KindLookup) -> Self {
        Self {
            manifest: Arc::new(TtsManifest::pinned().clone()),
            download: Arc::new(|dir, manifest, cancel, on_progress| {
                Box::pin(async move {
                    let downloader = download_tts::downloader(&dir)?;
                    download_tts::install(&downloader, &manifest, &dir, &cancel, on_progress).await
                })
            }),
            kinds,
        }
    }
}

/// The reply being spoken, as the renderer sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Speaking {
    pub session_id: String,
    pub reply_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TtsStatus {
    pub model: ModelState,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub clip: Option<ClipInfo>,
    pub speaking: Option<Speaking>,
}

impl TtsStatus {
    /// What the disk says when nothing is downloading.
    fn at_rest(data_dir: &Path, model_dir: &Path, files: &Manifest, total: u64) -> Self {
        let model = disk_status(data_dir, model_dir, files).model;
        let have = if model == ModelState::Ready { total } else { 0 };
        Self {
            model,
            downloaded_bytes: have,
            total_bytes: total,
            free_bytes: free_bytes(data_dir),
            clip: None,
            speaking: None,
        }
    }
}

/// The last text-to-speech status, which `voice:state` reuses because the recording manager
/// emits it while holding its lock, so it must not touch the disk.
pub(super) type TtsView = Arc<Mutex<TtsStatus>>;

pub(super) fn initial_view(data_dir: &Path, parts: &TtsParts) -> TtsView {
    Arc::new(Mutex::new(TtsStatus::at_rest(
        data_dir,
        &tts_model_dir(data_dir),
        &parts.manifest.files_manifest(),
        parts.manifest.archive.bytes,
    )))
}

/// Forwards the speech events to the renderer and remembers what is being spoken, in the cached
/// view too: `voice:state` rows carry `speaking`, and a stale one would keep a Stop button up.
struct SpeakOut {
    emit: Emit,
    speaking: Arc<Mutex<Option<Speaking>>>,
    view: TtsView,
}

impl SpeakSink for SpeakOut {
    fn emit(&self, event: SpeakEvent) {
        if let SpeakEvent::State {
            session_id,
            reply_id,
            speaking,
        } = &event
        {
            let now = speaking.then(|| Speaking {
                session_id: session_id.clone(),
                reply_id: reply_id.clone(),
            });
            *lock(&self.speaking) = now.clone();
            lock(&self.view).speaking = now;
        }
        let payload = event.payload();
        match event {
            SpeakEvent::State { .. } => self.send(VOICE_SPEAK_STATE, payload),
            SpeakEvent::Error { .. } => self.send(VOICE_SPEAK_ERROR, payload),
        }
    }
}

impl SpeakOut {
    fn send(&self, name: &'static str, payload: serde_json::Value) {
        (self.emit)(name, payload);
    }
}

pub(super) struct Tts {
    data_dir: PathBuf,
    model_dir: PathBuf,
    manifest: Arc<TtsManifest>,
    files: Manifest,
    archive_name: String,
    download_with: TtsDownloadFn,
    download: Mutex<Option<DownloadRun>>,
    /// Set while the model folder is being deleted, so nothing speaks from files being removed.
    removing: AtomicBool,
    clip: Mutex<Option<ClipInfo>>,
    speaking: Arc<Mutex<Option<Speaking>>>,
    speak: SpeakManager<ClosureSpawner>,
    cloud: CloudSpeaker,
    view: TtsView,
}

impl Tts {
    pub(super) fn new(
        data_dir: &Path,
        parts: TtsParts,
        manager: &VoiceManager<ClosureSpawner>,
        emit: Emit,
        view: TtsView,
    ) -> Self {
        let model_dir = tts_model_dir(data_dir);
        let files = parts.manifest.files_manifest();
        let speaking = Arc::new(Mutex::new(None));
        let sink = SpeakOut {
            emit,
            speaking: Arc::clone(&speaking),
            view: Arc::clone(&view),
        };
        let speak = SpeakManager::new(
            manager,
            Arc::new(sink),
            parts.kinds,
            model_dir.clone(),
            files.clone(),
            reference_clip_path(data_dir),
            parts.manifest.default_voice_path(&model_dir),
        );
        Self {
            data_dir: data_dir.to_path_buf(),
            archive_name: parts.manifest.archive_manifest().files[0].path.clone(),
            model_dir,
            manifest: parts.manifest,
            files,
            download_with: parts.download,
            download: Mutex::new(None),
            removing: AtomicBool::new(false),
            clip: Mutex::new(None),
            speaking,
            speak,
            cloud: CloudSpeaker::new().with_usage(manager.cloud_usage_sink()),
            view,
        }
    }

    /// Reads the disk and the download slot only, and refreshes the view.
    pub(super) fn status(&self) -> TtsStatus {
        let running = lock(&self.download).as_ref().map(|run| run.progress);
        let mut status = match running {
            Some(progress) => TtsStatus {
                // The archive is whole but the files are not yet unpacked and checked.
                model: if progress.downloaded_bytes >= progress.total_bytes {
                    ModelState::Verifying
                } else {
                    ModelState::Downloading
                },
                downloaded_bytes: progress.downloaded_bytes,
                total_bytes: progress.total_bytes,
                free_bytes: free_bytes(&self.data_dir),
                clip: None,
                speaking: None,
            },
            None => TtsStatus::at_rest(
                &self.data_dir,
                &self.model_dir,
                &self.files,
                self.manifest.archive.bytes,
            ),
        };
        status.clip = lock(&self.clip).clone();
        status.speaking = lock(&self.speaking).clone();
        *lock(&self.view) = status.clone();
        status
    }
}

fn removal_busy() -> ServiceError {
    ServiceError::new("busy", "The spoken-replies voice model is being removed")
}

impl VoiceService {
    /// Joins the download already running, or starts one that outlives this request.
    pub async fn download_tts(self: &Arc<Self>) -> Result<VoiceStatus, ServiceError> {
        if self.tts.removing.load(Ordering::SeqCst) {
            return Err(removal_busy());
        }
        let mut finished = self.join_or_start_tts_download();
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

    fn join_or_start_tts_download(
        self: &Arc<Self>,
    ) -> watch::Receiver<Option<Result<(), Failure>>> {
        let (cancel, sender, receiver) = {
            let mut slot = lock(&self.tts.download);
            if let Some(run) = slot.as_ref() {
                return run.finished.clone();
            }
            let (sender, receiver) = watch::channel(None);
            let cancel = Arc::new(AtomicBool::new(false));
            *slot = Some(DownloadRun {
                cancel: Arc::clone(&cancel),
                progress: Progress {
                    downloaded_bytes: 0,
                    total_bytes: self.tts.manifest.archive.bytes,
                },
                finished: receiver.clone(),
            });
            (cancel, sender, receiver)
        };
        self.emit_status();
        let service = Arc::clone(self);
        tokio::spawn(async move { service.run_tts_download(cancel, sender).await });
        receiver
    }

    async fn run_tts_download(
        self: Arc<Self>,
        cancel: Arc<AtomicBool>,
        sender: watch::Sender<Option<Result<(), Failure>>>,
    ) {
        // Frees the slot even if the download panics; otherwise every later request would join it.
        let slot = SlotGuard(&self.tts.download);
        let reporter = Arc::clone(&self);
        let result = (self.tts.download_with)(
            self.tts.model_dir.clone(),
            Arc::clone(&self.tts.manifest),
            cancel,
            Box::new(move |progress| reporter.report_tts_progress(progress)),
        )
        .await;
        drop(slot);
        self.emit_status();
        let outcome = result.map_err(|err| Failure(ServiceError::new(err.code(), err.to_string())));
        let _ = sender.send(Some(outcome));
    }

    fn report_tts_progress(&self, progress: Progress) {
        if let Some(run) = lock(&self.tts.download).as_mut() {
            run.progress = progress;
        }
        self.send(
            VOICE_DOWNLOAD_PROGRESS,
            json!({
                "model": "tts",
                "file": self.tts.archive_name,
                "fileBytes": progress.downloaded_bytes,
                "fileTotal": progress.total_bytes,
                "downloadedBytes": progress.downloaded_bytes,
                "totalBytes": progress.total_bytes,
            }),
        );
    }

    pub fn cancel_tts_download(&self) {
        self.cancel_tts_running();
    }

    pub(super) fn cancel_tts_running(
        &self,
    ) -> Option<watch::Receiver<Option<Result<(), Failure>>>> {
        let slot = lock(&self.tts.download);
        let run = slot.as_ref()?;
        run.cancel.store(true, Ordering::Relaxed);
        Some(run.finished.clone())
    }

    /// Stops speech, then deletes the model folder; the reply-voice clip stays. The sidecar is
    /// stopped first because it holds the weights open.
    pub async fn remove_tts_model(&self) -> Result<VoiceStatus, ServiceError> {
        if self.tts.removing.swap(true, Ordering::SeqCst) {
            return Err(removal_busy());
        }
        let _removing = RemovingGuard(&self.tts.removing);
        self.refuse_while_recording()?;
        if let Some(mut finished) = self.cancel_tts_running() {
            let _ = finished.wait_for(Option::is_some).await;
        }
        self.tts.speak.stop_speaking().await;
        self.refuse_while_recording()?;
        self.manager.shutdown();
        let dir = self.tts.model_dir.clone();
        tokio::task::spawn_blocking(move || download_tts::remove(&dir))
            .await
            .map_err(|err| ServiceError::new("internal", err.to_string()))?
            .map_err(|err| {
                ServiceError::new(
                    "internal",
                    format!("could not remove the voice model: {err}"),
                )
            })?;
        self.emit_status();
        Ok(self.status())
    }

    /// Queues one sentence; see `SpeakManager::speak`.
    pub async fn speak(
        &self,
        session_id: String,
        reply_id: String,
        index: u32,
        text: String,
        enabled: bool,
    ) -> Result<(), ServiceError> {
        if self.tts.removing.load(Ordering::SeqCst) {
            return Err(removal_busy());
        }
        Ok(self
            .tts
            .speak
            .speak(session_id, reply_id, index, text, enabled)
            .await?)
    }

    /// Idempotent; resolves once output is silent.
    pub async fn stop_speaking(&self) {
        self.tts.cloud.stop_all();
        self.tts.speak.stop_speaking().await;
    }

    /// Stops one reply, cloud or local, and leaves every other reply speaking. It works for a
    /// reply that has not sent a sentence yet, so its first sentence is refused when it comes.
    pub async fn stop_reply(&self, reply_id: &str) {
        self.tts.cloud.stop_reply(reply_id);
        self.tts.speak.stop_reply(reply_id).await;
    }

    /// The Gemini-voiced reply pipeline; it shares this service's player, so stops reach both.
    pub fn cloud_speaker(&self) -> &CloudSpeaker {
        &self.tts.cloud
    }

    /// Plays clips Gemini synthesised, through the same reply bookkeeping as local speech.
    pub fn reply_player(&self) -> &SpeakManager<ClosureSpawner> {
        &self.tts.speak
    }

    /// Records what the settings and the disk say about the clip, for the status.
    pub fn show_reply_clip(&self, clip: Option<ClipInfo>) {
        *lock(&self.tts.clip) = clip;
    }

    /// A clip was picked or removed: the next sentence loads the model with it.
    pub fn reply_clip_changed(&self, clip: Option<ClipInfo>) {
        self.show_reply_clip(clip);
        self.tts.speak.clip_changed();
        self.emit_status();
    }
}
