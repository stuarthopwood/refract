//! The cloud-audio half of the sidecar client (protocol version 3): a recording captured as a clip
//! the app sends to Gemini, and chunked PCM the sidecar plays for a Gemini-spoken sentence.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use refract_voice::protocol::{encode_pcm16, CaptureMode, Command, AUDIO_CHUNK_BYTES};
use refract_voice::PROTOCOL_VERSION;
use tokio::io::AsyncWrite;
use tokio::sync::oneshot;

use super::{exited, internal, lock, Shared, SidecarClient};
use crate::voice::error::VoiceError;
use crate::voice::gemini::GeminiError;

/// The longest recording the app accepts back.
const MAX_CLIP_SECONDS: f64 = 300.0;
/// 300 s of 16 kHz mono 16-bit PCM (9.6 MB).
const MAX_CLIP_BYTES: usize = 300 * 16_000 * 2;

/// How long `stop_clip` waits for the sidecar to deliver the whole clip after `stop`.
const CLIP_TIMEOUT: Duration = Duration::from_secs(30);
/// How long a first cloud capture waits for the sidecar to say which version it speaks.
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// Base64 of a full chunk; a longer line is not one of ours.
const MAX_CHUNK_CHARS: usize = AUDIO_CHUNK_BYTES.div_ceil(3) * 4;

/// A recording the sidecar captured as audio: 16 kHz mono little-endian PCM16.
#[derive(Debug, Clone, PartialEq)]
pub struct ClipRecording {
    pub pcm: Vec<u8>,
    pub seconds: f64,
}

/// A cloud-audio call failed: the sidecar is too old for it, or an ordinary voice failure.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CloudAudioError {
    #[error("The voice component is out of date. Reinstall Refract.")]
    Outdated,
    #[error(transparent)]
    Voice(#[from] VoiceError),
}

impl CloudAudioError {
    /// The Gemini error for an outdated sidecar; `None` for an ordinary voice failure.
    pub fn gemini(&self) -> Option<GeminiError> {
        matches!(self, Self::Outdated).then_some(GeminiError::SidecarOutdated)
    }
}

/// A `stop` waiting for its clip: chunks collect here until `audioEnd` completes it.
pub(super) struct ClipWait {
    pcm: Vec<u8>,
    next_seq: u32,
    reply: oneshot::Sender<Result<ClipRecording, VoiceError>>,
}

impl ClipWait {
    pub(super) fn abort(self, error: VoiceError) {
        let _ = self.reply.send(Err(error));
    }
}

/// One `audioChunk`. A chunk out of order, malformed, or past the cap fails the whole clip.
/// False when `id` is no pending clip, so a Live capture's chunk goes on to its own consumer.
pub(super) fn on_chunk(shared: &Mutex<Shared>, id: u64, seq: u32, pcm: &str) -> bool {
    let mut shared = lock(shared);
    let Some(wait) = shared.clips.get_mut(&id) else {
        return false;
    };
    let outcome = if seq != wait.next_seq {
        Err("the recording arrived out of order")
    } else if pcm.len() > MAX_CHUNK_CHARS {
        Err("a recording chunk was too large")
    } else {
        match BASE64.decode(pcm) {
            Ok(bytes) if !bytes.len().is_multiple_of(2) => {
                Err("the recording was not whole samples")
            }
            Ok(bytes) if wait.pcm.len() + bytes.len() > MAX_CLIP_BYTES => {
                Err("the recording is too long")
            }
            Ok(bytes) => {
                wait.pcm.extend_from_slice(&bytes);
                wait.next_seq += 1;
                Ok(())
            }
            Err(_) => Err("the recording could not be decoded"),
        }
    };
    if let Err(reason) = outcome {
        if let Some(wait) = shared.clips.remove(&id) {
            wait.abort(internal(reason));
        }
    }
    true
}

/// `audioEnd`: hands the collected clip to the `stop_clip` that asked for it. False when `id` is
/// no pending clip, so a Live capture's end goes on to its own consumer.
pub(super) fn on_end(shared: &Mutex<Shared>, id: u64, seconds: f64) -> bool {
    let Some(wait) = lock(shared).clips.remove(&id) else {
        return false;
    };
    if seconds.is_finite() && (0.0..=MAX_CLIP_SECONDS).contains(&seconds) {
        let _ = wait.reply.send(Ok(ClipRecording {
            pcm: wait.pcm,
            seconds,
        }));
    } else {
        wait.abort(internal("the recording is too long"));
    }
    true
}

/// An `error` naming a pending `stop_clip` ends it. False when `id` is not one.
pub(super) fn on_error(shared: &Mutex<Shared>, id: u64, error: &VoiceError) -> bool {
    match lock(shared).clips.remove(&id) {
        Some(wait) => {
            wait.abort(error.clone());
            true
        }
        None => false,
    }
}

/// The host speaks the current protocol version, and a sidecar answers in the version of the
/// command it last read. A line below it therefore comes from a build that rejected ours, and
/// cannot do cloud audio.
pub(super) fn note_version(shared: &Mutex<Shared>, version: u32) {
    let mut shared = lock(shared);
    if version < PROTOCOL_VERSION {
        shared.outdated = true;
    }
    if !shared.answered {
        shared.answered = true;
        shared.first_line.notify_one();
    }
}

impl<W: AsyncWrite + Unpin + Send> SidecarClient<W> {
    /// Settles whether the sidecar can do cloud audio before a capture. A fresh sidecar has said
    /// nothing about its version, and a cloud start skips the load that would, so ask it once.
    pub async fn probe_cloud_audio(&self) -> Result<(), CloudAudioError> {
        let first_line = {
            let shared = lock(&self.shared);
            (!shared.answered).then(|| Arc::clone(&shared.first_line))
        };
        if let Some(first_line) = first_line {
            self.notify(|id| Command::Devices { id }).await?;
            // A silent sidecar is assumed current, as one that was never asked is.
            let _ = tokio::time::timeout(PROBE_TIMEOUT, first_line.notified()).await;
        }
        self.require_cloud_audio()
    }

    /// Starts a capture. `Audio` returns a clip on `stop_clip` instead of a transcript and needs a
    /// version 3 sidecar. A failure arrives as a `SidecarEvent::Error` carrying the id returned here.
    pub async fn start_with(
        &self,
        device_id: Option<String>,
        capture: CaptureMode,
    ) -> Result<u64, CloudAudioError> {
        if !capture.is_transcribe() {
            self.require_cloud_audio()?;
        }
        Ok(self
            .notify(|id| Command::Start {
                id,
                device_id,
                capture,
            })
            .await?)
    }

    /// Ends an `Audio` capture and collects its clip: at most 300 s (9.6 MB).
    pub async fn stop_clip(&self) -> Result<ClipRecording, VoiceError> {
        let id = self.next_id();
        let (reply, clip) = oneshot::channel();
        {
            let mut shared = lock(&self.shared);
            if shared.closed {
                return Err(exited());
            }
            shared.clips.insert(
                id,
                ClipWait {
                    pcm: Vec::new(),
                    next_seq: 0,
                    reply,
                },
            );
        }
        if let Err(err) = self.write(&Command::Stop { id }).await {
            lock(&self.shared).clips.remove(&id);
            return Err(err);
        }
        match tokio::time::timeout(CLIP_TIMEOUT, clip).await {
            Ok(reply) => reply.unwrap_or_else(|_| Err(exited())),
            Err(_) => {
                lock(&self.shared).clips.remove(&id);
                Err(internal("the recording did not arrive in time"))
            }
        }
    }

    /// Plays one sentence of Gemini audio under `reply_id`/`index`, in chunks of at most
    /// `AUDIO_CHUNK_BYTES`. `keep_going` is asked before each chunk after the first, so a stopped
    /// reply stops sending. Returns the first chunk's id, which names any refusal.
    pub async fn play_audio(
        &self,
        reply_id: &str,
        index: u32,
        sample_rate: u32,
        pcm: &[i16],
        keep_going: impl Fn() -> bool,
    ) -> Result<u64, CloudAudioError> {
        self.require_cloud_audio()?;
        if pcm.is_empty() || sample_rate == 0 {
            return Err(internal("there is no audio to play").into());
        }
        let chunks = pcm.chunks(AUDIO_CHUNK_BYTES / 2);
        let count = chunks.len();
        let mut first = 0;
        for (seq, chunk) in chunks.enumerate() {
            if seq > 0 && !keep_going() {
                break;
            }
            let id = self
                .notify(|id| Command::PlayAudio {
                    id,
                    reply_id: reply_id.to_owned(),
                    index,
                    sample_rate,
                    seq: seq as u32,
                    last: seq + 1 == count,
                    pcm: encode_pcm16(chunk),
                })
                .await?;
            if seq == 0 {
                first = id;
            }
        }
        Ok(first)
    }

    /// A sidecar that answered below version 3 cannot capture or play cloud audio. One that has
    /// not answered yet is assumed current: the app and its sidecar ship together.
    fn require_cloud_audio(&self) -> Result<(), CloudAudioError> {
        if lock(&self.shared).outdated {
            return Err(CloudAudioError::Outdated);
        }
        Ok(())
    }
}
