//! The app's end of the sidecar's newline-delimited JSON protocol (ADR 0022): sends commands,
//! pairs replies with the command that caused them, and passes everything else to one consumer.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use refract_voice::protocol::{
    decode_versioned, encode_line, CaptureMode, Command, Event, ProtocolError, SpeakDoneReason,
};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command as Process};
use tokio::sync::{mpsc, oneshot, Mutex as AsyncMutex, Notify};

use super::error::VoiceError;

#[path = "sidecar_clip.rs"]
mod clip;
pub use clip::{ClipRecording, CloudAudioError};

const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Below-normal keeps dictation from starving the agents and builds the developer is running;
/// the measured slowdown was nil. No window stops a console flashing on every spawn.
pub const SIDECAR_CREATION_FLAGS: u32 = BELOW_NORMAL_PRIORITY_CLASS | CREATE_NO_WINDOW;

type Waiter = oneshot::Sender<Result<Event, VoiceError>>;

/// A command pipe whose type is erased, so the app holds one manager type for the real process and for test fakes.
pub type DynWriter = Box<dyn AsyncWrite + Unpin + Send>;

/// A `stop` waits this long plus the recorded time, so a slow sidecar under memory pressure still answers.
const STOP_BASE: Duration = Duration::from_secs(60);
/// The longest a `stop` waits, however long the recording ran.
const STOP_CAP: Duration = Duration::from_secs(180);
/// How long the best-effort `cancel` after a timed-out `stop` may take to write.
const CANCEL_WRITE: Duration = Duration::from_secs(2);

/// How long a `stop` after `recorded` of audio waits for its transcript or clip.
pub(super) fn stop_deadline(recorded: Duration) -> Duration {
    (STOP_BASE + recorded).min(STOP_CAP)
}

/// What the consumer sees: events no waiting request claimed, plus the end of the process.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SidecarEvent {
    Ready {
        id: u64,
        load_ms: u64,
    },
    Transcript {
        id: u64,
        text: String,
        audio_ms: u64,
        infer_ms: u64,
    },
    Error {
        id: Option<u64>,
        error: VoiceError,
    },
    /// First audio of a sentence reached the speaker.
    SpeakStarted {
        reply_id: String,
        index: u32,
    },
    /// A sentence finished, was stopped, or failed; a `stopped` one answers `speakStop`.
    SpeakDone {
        reply_id: String,
        index: u32,
        reason: SpeakDoneReason,
        audio_ms: u64,
    },
    /// The sidecar's output ended; every later request fails with `internal`.
    Exited,
    /// About 40 ms of 16 kHz mono PCM16, base64, from a Live capture.
    AudioChunk {
        id: u64,
        seq: u32,
        pcm: String,
    },
    /// A Live capture ended and the microphone is released.
    AudioEnd {
        id: u64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transcript {
    pub text: String,
    pub audio_ms: u64,
    pub infer_ms: u64,
}

#[derive(Default)]
struct Shared {
    pending: HashMap<u64, Waiter>,
    /// `stop_clip` calls waiting for their audio.
    clips: HashMap<u64, clip::ClipWait>,
    /// The sidecar answered below version 3, so it cannot do cloud audio.
    outdated: bool,
    /// A line has arrived, so `outdated` is settled.
    answered: bool,
    /// Woken by the first line, for a caller waiting to learn the sidecar's version.
    first_line: Arc<Notify>,
    /// Ids of `stop`s that timed out; their late replies are dropped so they cannot end a newer recording.
    abandoned: HashSet<u64>,
    closed: bool,
}

fn lock(shared: &Mutex<Shared>) -> MutexGuard<'_, Shared> {
    shared.lock().unwrap_or_else(PoisonError::into_inner)
}

fn internal(message: impl std::fmt::Display) -> VoiceError {
    VoiceError::Internal(message.to_string())
}

fn exited() -> VoiceError {
    internal("the speech sidecar is not running")
}

/// `W` is the command pipe. The reply pipe is handed to a task in `new`, so it is not part of the type.
pub struct SidecarClient<W> {
    writer: AsyncMutex<W>,
    shared: Arc<Mutex<Shared>>,
    next_id: AtomicU64,
}

impl<W: AsyncWrite + Unpin + Send> SidecarClient<W> {
    pub fn new<R>(reader: R, writer: W) -> (Self, mpsc::UnboundedReceiver<SidecarEvent>)
    where
        R: AsyncRead + Unpin + Send + 'static,
    {
        let shared = Arc::new(Mutex::new(Shared::default()));
        let (events, receiver) = mpsc::unbounded_channel();
        tokio::spawn(pump(reader, Arc::clone(&shared), events));
        let client = Self {
            writer: AsyncMutex::new(writer),
            shared,
            next_id: AtomicU64::new(1),
        };
        (client, receiver)
    }

    /// Resolves once the model is loaded; returns the load time in milliseconds.
    pub async fn load(&self, model_dir: &Path, threads: u32) -> Result<u64, VoiceError> {
        let model_dir = model_dir.to_string_lossy().into_owned();
        match self
            .call(|id| Command::Load {
                id,
                model_dir,
                threads,
            })
            .await?
        {
            Event::Ready { load_ms, .. } => Ok(load_ms),
            other => Err(internal(format!("unexpected reply to load: {other:?}"))),
        }
    }

    /// A successful start has no reply, so a failure arrives as a `SidecarEvent::Error` carrying the id returned here.
    pub async fn start(&self, device_id: Option<String>) -> Result<u64, VoiceError> {
        self.notify(|id| Command::Start {
            id,
            device_id,
            capture: CaptureMode::Transcribe,
        })
        .await
    }

    /// Ends the capture and waits for its transcript, at most `stop_deadline(recorded)` from the
    /// write. On expiry the sidecar is told to cancel and its late reply is ignored.
    pub async fn stop(&self, recorded: Duration) -> Result<Transcript, VoiceError> {
        let reply = self
            .call_within(stop_deadline(recorded), |id| Command::Stop { id })
            .await?;
        match reply {
            Event::Transcript {
                text,
                audio_ms,
                infer_ms,
                ..
            } => Ok(Transcript {
                text,
                audio_ms,
                infer_ms,
            }),
            other => Err(internal(format!("unexpected reply to stop: {other:?}"))),
        }
    }

    pub async fn cancel(&self) -> Result<u64, VoiceError> {
        self.notify(|id| Command::Cancel { id }).await
    }

    pub async fn shutdown(&self) -> Result<u64, VoiceError> {
        self.notify(|id| Command::Shutdown { id }).await
    }

    /// Resolves once the speech model is loaded and the reference clip encoded.
    pub async fn load_tts(&self, dir: &Path, clip: &Path, threads: u32) -> Result<u64, VoiceError> {
        let dir = dir.to_string_lossy().into_owned();
        let clip = clip.to_string_lossy().into_owned();
        match self
            .call(|id| Command::LoadTts {
                id,
                dir,
                clip,
                threads,
            })
            .await?
        {
            Event::TtsReady { load_ms, .. } => Ok(load_ms),
            other => Err(internal(format!("unexpected reply to loadTts: {other:?}"))),
        }
    }

    /// Queues one sentence. A refusal arrives as a `SidecarEvent::Error` carrying the id returned here.
    pub async fn speak(
        &self,
        reply_id: String,
        index: u32,
        text: String,
    ) -> Result<u64, VoiceError> {
        self.notify(|id| Command::Speak {
            id,
            reply_id,
            index,
            text,
        })
        .await
    }

    /// Always answered by one `SpeakDone` with reason `stopped`.
    pub async fn speak_stop(&self) -> Result<u64, VoiceError> {
        self.notify(|id| Command::SpeakStop { id }).await
    }

    /// Sends a Live audio command; any failure arrives as a `SidecarEvent::Error` carrying the id returned here.
    pub async fn send_live(&self, build: impl FnOnce(u64) -> Command) -> Result<u64, VoiceError> {
        self.notify(build).await
    }

    fn next_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    async fn write(&self, command: &Command) -> Result<(), VoiceError> {
        let line = encode_line(command).map_err(internal)?;
        let mut writer = self.writer.lock().await;
        writer.write_all(line.as_bytes()).await.map_err(internal)?;
        writer.flush().await.map_err(internal)
    }

    async fn notify(&self, build: impl FnOnce(u64) -> Command) -> Result<u64, VoiceError> {
        if lock(&self.shared).closed {
            return Err(exited());
        }
        let id = self.next_id();
        self.write(&build(id)).await?;
        Ok(id)
    }

    async fn call(&self, build: impl FnOnce(u64) -> Command) -> Result<Event, VoiceError> {
        let id = self.next_id();
        let reply = self.send_awaiting(id, &build(id)).await?;
        reply.await.unwrap_or_else(|_| Err(exited()))
    }

    /// Like `call`, but gives up after `deadline`: the waiter is dropped, the sidecar told to
    /// cancel, and a late reply to `id` ignored.
    async fn call_within(
        &self,
        deadline: Duration,
        build: impl FnOnce(u64) -> Command,
    ) -> Result<Event, VoiceError> {
        let id = self.next_id();
        let reply = self.send_awaiting(id, &build(id)).await?;
        match tokio::time::timeout(deadline, reply).await {
            Ok(reply) => reply.unwrap_or_else(|_| Err(exited())),
            Err(_) => {
                self.abandon(id).await;
                Err(internal("transcription timed out"))
            }
        }
    }

    async fn send_awaiting(
        &self,
        id: u64,
        command: &Command,
    ) -> Result<oneshot::Receiver<Result<Event, VoiceError>>, VoiceError> {
        let (waiter, reply) = oneshot::channel();
        {
            let mut shared = lock(&self.shared);
            if shared.closed {
                return Err(exited());
            }
            shared.pending.insert(id, waiter);
        }
        if let Err(err) = self.write(command).await {
            lock(&self.shared).pending.remove(&id);
            return Err(err);
        }
        Ok(reply)
    }

    /// Stops waiting on `id`: its late replies are dropped, and the sidecar is asked to cancel.
    async fn abandon(&self, id: u64) {
        {
            let mut shared = lock(&self.shared);
            shared.pending.remove(&id);
            shared.clips.remove(&id);
            shared.abandoned.insert(id);
        }
        let _ = tokio::time::timeout(CANCEL_WRITE, self.cancel()).await;
    }
}

fn is_abandoned(shared: &Mutex<Shared>, id: u64) -> bool {
    lock(shared).abandoned.contains(&id)
}

/// True for the last reply to an abandoned id, which is dropped.
fn forget_abandoned(shared: &Mutex<Shared>, id: u64) -> bool {
    lock(shared).abandoned.remove(&id)
}

async fn pump<R: AsyncRead + Unpin>(
    reader: R,
    shared: Arc<Mutex<Shared>>,
    events: mpsc::UnboundedSender<SidecarEvent>,
) {
    let mut lines = BufReader::new(reader).lines();
    let mut ended = "the speech sidecar stopped".to_owned();
    while let Ok(Some(line)) = lines.next_line().await {
        match decode_versioned::<Event>(&line) {
            Ok((version, event)) => {
                clip::note_version(&shared, version);
                dispatch(event, &shared, &events);
            }
            // A newer sidecar may add event types; skipping them keeps an old app working.
            Err(ProtocolError::Malformed(_)) => {}
            Err(err @ ProtocolError::UnsupportedVersion { .. }) => {
                ended = err.to_string();
                break;
            }
        }
    }
    let (waiting, clips) = {
        let mut shared = lock(&shared);
        shared.closed = true;
        (
            std::mem::take(&mut shared.pending),
            std::mem::take(&mut shared.clips),
        )
    };
    for waiter in waiting.into_values() {
        let _ = waiter.send(Err(internal(&ended)));
    }
    for wait in clips.into_values() {
        wait.abort(internal(&ended));
    }
    let _ = events.send(SidecarEvent::Exited);
}

fn dispatch(event: Event, shared: &Mutex<Shared>, events: &mpsc::UnboundedSender<SidecarEvent>) {
    let waiter = |id: u64| lock(shared).pending.remove(&id);
    match event {
        Event::AudioChunk { id, .. } if is_abandoned(shared, id) => {}
        Event::AudioEnd { id, .. }
        | Event::Transcript { id, .. }
        | Event::Error { id: Some(id), .. }
            if forget_abandoned(shared, id) => {}
        // A pending clip claims its chunks; any other capture is Live, and goes to its consumer.
        Event::AudioChunk { id, seq, pcm } => {
            if !clip::on_chunk(shared, id, seq, &pcm) {
                let _ = events.send(SidecarEvent::AudioChunk { id, seq, pcm });
            }
        }
        Event::AudioEnd { id, seconds } => {
            if !clip::on_end(shared, id, seconds) {
                let _ = events.send(SidecarEvent::AudioEnd { id });
            }
        }
        // Level meters and device lists are not consumed here.
        Event::Level { .. } | Event::Devices { .. } => {}
        // Nothing waits for a load the caller gave up on.
        ready @ Event::TtsReady { id, .. } => {
            if let Some(waiter) = waiter(id) {
                let _ = waiter.send(Ok(ready));
            }
        }
        Event::SpeakStarted {
            reply_id,
            index,
            first_audio_ms,
        } => {
            log::debug!("voice speakStarted sentence {index}: first audio {first_audio_ms} ms");
            let _ = events.send(SidecarEvent::SpeakStarted { reply_id, index });
        }
        Event::SpeakDone {
            reply_id,
            index,
            reason,
            audio_ms,
            infer_ms,
        } => {
            log::debug!(
                "voice speakDone sentence {index}: {reason:?}, {audio_ms} ms of audio, {infer_ms} ms to generate"
            );
            let _ = events.send(SidecarEvent::SpeakDone {
                reply_id,
                index,
                reason,
                audio_ms,
            });
        }
        Event::Ready { id, load_ms } => match waiter(id) {
            Some(waiter) => {
                let _ = waiter.send(Ok(Event::Ready { id, load_ms }));
            }
            None => {
                let _ = events.send(SidecarEvent::Ready { id, load_ms });
            }
        },
        Event::Transcript {
            id,
            text,
            audio_ms,
            infer_ms,
        } => match waiter(id) {
            Some(waiter) => {
                let _ = waiter.send(Ok(Event::Transcript {
                    id,
                    text,
                    audio_ms,
                    infer_ms,
                }));
            }
            None => {
                let _ = events.send(SidecarEvent::Transcript {
                    id,
                    text,
                    audio_ms,
                    infer_ms,
                });
            }
        },
        Event::Error { id, code, message } => {
            let error = VoiceError::from_sidecar(code, message);
            if id.is_some_and(|id| clip::on_error(shared, id, &error)) {
                return;
            }
            match id.and_then(waiter) {
                Some(waiter) => {
                    let _ = waiter.send(Err(error));
                }
                None => {
                    let _ = events.send(SidecarEvent::Error { id, error });
                }
            }
        }
    }
}

/// A running sidecar. Dropping it kills the process.
pub struct SpawnedSidecar {
    pub client: SidecarClient<DynWriter>,
    pub events: mpsc::UnboundedReceiver<SidecarEvent>,
    child: Child,
}

impl SpawnedSidecar {
    pub async fn kill(&mut self) {
        let _ = self.child.kill().await;
    }

    /// The child is returned so its owner can keep it alive; dropping it kills the process.
    pub fn into_parts(
        self,
    ) -> (
        SidecarClient<DynWriter>,
        mpsc::UnboundedReceiver<SidecarEvent>,
        Child,
    ) {
        (self.client, self.events, self.child)
    }
}

pub fn spawn_sidecar(path: &Path, threads: u32) -> Result<SpawnedSidecar, VoiceError> {
    let mut child = Process::new(path)
        .arg(format!("--num-threads={threads}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(SIDECAR_CREATION_FLAGS)
        .kill_on_drop(true)
        .spawn()
        .map_err(|err| internal(format!("could not start the speech sidecar: {err}")))?;
    let pipes = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let (Some(stdin), Some(stdout), Some(stderr)) = pipes else {
        return Err(internal("the speech sidecar's pipes were not created"));
    };
    tokio::spawn(drain_stderr(stderr));
    let (client, events) = SidecarClient::new(stdout, Box::new(stdin) as DynWriter);
    Ok(SpawnedSidecar {
        client,
        events,
        child,
    })
}

/// Reads stderr so a full pipe never blocks the sidecar. Only the line count is logged: its
/// lines can hold file paths and transcript timings that have no place in the app log.
async fn drain_stderr<R: AsyncRead + Unpin>(stderr: R) {
    let mut lines = BufReader::new(stderr).lines();
    let mut count = 0u64;
    while let Ok(Some(_)) = lines.next_line().await {
        count += 1;
    }
    log::debug!("speech sidecar wrote {count} stderr line(s)");
}

#[cfg(test)]
#[path = "sidecar.test.rs"]
mod tests;
