//! Dictation through Gemini: the manager records a clip in the sidecar, then hands it to a
//! transcribe closure. The events it produces match the local path so send-on-release is unchanged.

use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Notify;
use tokio::time::Instant;

use super::cloud_usage::UsageRow;
use super::error::VoiceError;
use super::events::{Outcome, VoiceEvent};
use super::gemini::errors::FailedCall;
use super::gemini::transcribe::Transcript;
use super::manager::Inner;
use super::sidecar::{ClipRecording, SidecarClient};
use super::spawn::Spawner;
use crate::usage::voice_recorder::{EndReason, VoiceMode};

/// The pending transcription of one clip: the transcript, or the failed call with what it spent.
pub type TranscribeFuture = Pin<Box<dyn Future<Output = Result<Transcript, FailedCall>> + Send>>;
/// Turns a recorded clip into text; the IPC layer closes over the key and model.
pub type CloudTranscribe = Arc<dyn Fn(ClipRecording) -> TranscribeFuture + Send + Sync>;

/// The transcript event for a clip of `seconds`, shaped exactly like the local one.
pub fn transcript_event(
    session_id: String,
    text: String,
    seconds: f64,
    infer_ms: u64,
) -> VoiceEvent {
    VoiceEvent::Transcript {
        session_id,
        text,
        audio_ms: (seconds * 1000.0).round().max(0.0) as u64,
        infer_ms,
    }
}

/// The failure event for a clip Gemini could not transcribe; the message names the model, the
/// status and Google's reason and never carries the key.
pub fn error_event(session_id: String, failed: &FailedCall) -> VoiceEvent {
    VoiceEvent::GeminiError {
        session_id,
        code: failed.error.code(),
        message: failed.message(),
    }
}

/// One recorded clip on its way to Gemini: the sidecar to collect it from and what the use needs.
pub(super) struct ClipJob<W> {
    pub(super) client: Arc<SidecarClient<W>>,
    pub(super) seq: u64,
    pub(super) session_id: String,
    pub(super) transcribe: CloudTranscribe,
    /// Wakes when the recording is cancelled or fails, so the pending call is dropped.
    pub(super) abort: Arc<Notify>,
    /// Labels the usage row; `None` when the use is not counted.
    pub(super) model: Option<String>,
    /// Set by the length cap, so a clean finish reads as `Limit`.
    pub(super) hit_limit: Arc<AtomicBool>,
    /// How long the recording ran, which sets how long the sidecar may take to hand the clip back.
    pub(super) recorded: Duration,
}

impl<S: Spawner> Inner<S> {
    /// Collects the clip and transcribes it, then reports exactly one terminal event. A cancel or
    /// failure that ends the recording first wakes `abort`, which drops the pending clip and HTTP
    /// call so nothing is reported or kept running.
    pub(super) async fn finish_clip(self: &Arc<Self>, job: ClipJob<S::Writer>) {
        let ClipJob {
            client,
            seq,
            session_id,
            transcribe,
            abort,
            model,
            hit_limit,
            recorded,
        } = job;
        let work = async {
            let clip = client.stop_clip(recorded).await?;
            let seconds = clip.seconds;
            // Opened only now: a use that never reaches Gemini is not a Gemini use.
            let usage = self.open_clip_row(seq, model.as_deref());
            if let Some(row) = &usage {
                row.record_audio(seconds);
            }
            let began = Instant::now();
            let text = transcribe(clip).await;
            let infer_ms = u64::try_from(began.elapsed().as_millis()).unwrap_or(u64::MAX);
            Ok::<_, VoiceError>((text, seconds, infer_ms, usage))
        };
        let outcome = tokio::select! {
            outcome = work => outcome,
            () = abort.notified() => return,
        };
        let mut guard = self.lock();
        let state = &mut *guard;
        if state.active.as_ref().is_none_or(|active| active.seq != seq) {
            return;
        }
        state.active = None;
        if let Ok((text, _, _, Some(row))) = &outcome {
            match text {
                Ok(transcript) => row.finish(
                    transcript.audio_seconds,
                    transcript.usage_metadata.as_ref(),
                    if hit_limit.load(Ordering::Relaxed) {
                        EndReason::Limit
                    } else {
                        EndReason::Normal
                    },
                ),
                Err(failed) => row.finish(
                    failed.audio_seconds,
                    failed.usage_metadata.as_ref(),
                    EndReason::Error,
                ),
            }
        }
        match outcome {
            Ok((Ok(transcript), _, _, _)) if transcript.text.trim().is_empty() => {
                self.emit(VoiceEvent::Outcome {
                    session_id,
                    kind: Outcome::Empty,
                })
            }
            Ok((Ok(transcript), seconds, infer_ms, _)) => {
                self.emit(transcript_event(
                    session_id,
                    transcript.text,
                    seconds,
                    infer_ms,
                ));
            }
            Ok((Err(failed), _, _, _)) => {
                log::warn!(
                    "gemini dictation failed: code={} model={} status={:?} reason={}",
                    failed.error.code(),
                    failed.model,
                    failed.detail.status,
                    failed.detail.reason.as_deref().unwrap_or("none")
                );
                self.emit(error_event(session_id, &failed));
            }
            Err(error) => self.emit(VoiceEvent::Error {
                session_id: Some(session_id),
                error,
            }),
        }
        self.emit(VoiceEvent::State(None));
        self.arm_idle(state);
    }

    /// Opens the dictation row for recording `seq` and parks it on the recording so a cancel can
    /// close it; `None` when the recording is gone, uncounted, or the sink cannot count.
    fn open_clip_row(&self, seq: u64, model: Option<&str>) -> Option<Arc<UsageRow>> {
        let mut state = self.lock();
        let active = state.active.as_mut().filter(|active| active.seq == seq)?;
        let row = self.open_usage(VoiceMode::Dictation, model?)?;
        active.usage = Some(Arc::clone(&row));
        Some(row)
    }
}

#[cfg(test)]
#[path = "cloud_dictation.test.rs"]
mod tests;
