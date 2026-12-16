//! Dictation through Gemini: the manager records a clip in the sidecar, then hands it to a
//! transcribe closure. The events it produces match the local path so send-on-release is unchanged.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use tokio::sync::Notify;
use tokio::time::Instant;

use super::cloud_usage::UsageRow;
use super::error::VoiceError;
use super::events::{Outcome, VoiceEvent};
use super::gemini::errors::FailedCall;
use super::gemini::transcribe::Transcript;
use super::gemini::GeminiError;
use super::manager::Inner;
use super::sidecar::{ClipRecording, SidecarClient};
use super::spawn::Spawner;
use crate::usage::voice_recorder::EndReason;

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

/// The failure event for a clip Gemini could not transcribe; the message never carries the key.
pub fn error_event(session_id: String, error: &GeminiError) -> VoiceEvent {
    VoiceEvent::GeminiError {
        session_id,
        code: error.code(),
        message: error.to_string(),
    }
}

impl<S: Spawner> Inner<S> {
    /// Collects the clip and transcribes it, then reports exactly one terminal event. A cancel or
    /// failure that ends the recording first wakes `abort`, which drops the pending clip and HTTP
    /// call so nothing is reported or kept running.
    pub(super) async fn finish_clip(
        self: &Arc<Self>,
        client: Arc<SidecarClient<S::Writer>>,
        seq: u64,
        session_id: String,
        transcribe: CloudTranscribe,
        abort: Arc<Notify>,
        usage: Option<Arc<UsageRow>>,
    ) {
        let work = async {
            let clip = client.stop_clip().await?;
            let seconds = clip.seconds;
            if let Some(row) = &usage {
                row.record_audio(seconds);
            }
            let began = Instant::now();
            let text = transcribe(clip).await;
            let infer_ms = u64::try_from(began.elapsed().as_millis()).unwrap_or(u64::MAX);
            Ok::<_, VoiceError>((text, seconds, infer_ms))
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
        if let Some(row) = &usage {
            match &outcome {
                Ok((Ok(transcript), _, _)) => row.finish(
                    transcript.audio_seconds,
                    transcript.usage_metadata.as_ref(),
                    row.success_reason(),
                ),
                Ok((Err(failed), _, _)) => row.finish(
                    failed.audio_seconds,
                    failed.usage_metadata.as_ref(),
                    EndReason::Error,
                ),
                Err(_) => row.finish(0.0, None, EndReason::Error),
            }
        }
        match outcome {
            Ok((Ok(transcript), _, _)) if transcript.text.trim().is_empty() => {
                self.emit(VoiceEvent::Outcome {
                    session_id,
                    kind: Outcome::Empty,
                })
            }
            Ok((Ok(transcript), seconds, infer_ms)) => {
                self.emit(transcript_event(
                    session_id,
                    transcript.text,
                    seconds,
                    infer_ms,
                ));
            }
            Ok((Err(failed), _, _)) => self.emit(error_event(session_id, &failed.error)),
            Err(error) => self.emit(VoiceEvent::Error {
                session_id: Some(session_id),
                error,
            }),
        }
        self.emit(VoiceEvent::State(None));
        self.arm_idle(state);
    }
}

#[cfg(test)]
#[path = "cloud_dictation.test.rs"]
mod tests;
