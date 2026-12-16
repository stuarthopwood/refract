// Live audio through the speech sidecar: it owns the microphone and the speaker, so Gemini Live
// shares the device handling dictation and spoken replies already use. The session loop regroups
// capture into 40 ms frames and reply audio into playback blocks, so this layer forwards bytes as they come.
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use refract_voice::protocol::Command;
use tokio::io::AsyncWrite;
use tokio::sync::{mpsc, oneshot, watch, Mutex as AsyncMutex};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::audio::{AudioError, LiveAudio, LiveAudioError};
use super::clock::BoxFuture;
use crate::voice::error::VoiceError;
use crate::voice::sidecar::{SidecarClient, SidecarEvent};
use refract_voice::PROTOCOL_VERSION;

/// How long a sidecar gets to refuse the probe; an older one answers at once, a current one stays silent.
const PROBE_WINDOW: Duration = Duration::from_millis(250);
const START_TIMEOUT: Duration = Duration::from_secs(5);
const STOP_TIMEOUT: Duration = Duration::from_secs(1);

/// Sample rate of the reply audio Gemini sends.
const PLAY_RATE: u32 = 24_000;
const SAMPLE_BYTES: u64 = 2;

/// Playback the app lets pile up in the sidecar; under its own cap so a refusal stays exceptional.
const LOCAL_PLAY_CAP: Duration = Duration::from_secs(4);

/// Sidecar events waiting for the demux; capture arrives in 40 ms-scale chunks, so this is seconds of slack.
const EVENT_QUEUE: usize = 256;
/// Slots only end, error and exit events may use, so an audio flood never hides the end of a capture.
const CONTROL_RESERVE: usize = 8;
/// Microphone chunks waiting for the session loop; the last slot is the end marker's.
const CAPTURE_QUEUE: usize = 64;
/// Commands waiting for the writer task; playback is paced to the sidecar, so a deeper queue means a stuck pipe.
const WRITE_QUEUE: usize = 64;

type WriteRequest = (LiveCommand, oneshot::Sender<Result<u64, VoiceError>>);

/// What the Live audio layer asks the sidecar to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveCommand {
    /// Starts streaming the microphone.
    CaptureStart,
    /// Ends the capture; answered by `audioEnd`.
    CaptureStop,
    /// Base64 PCM16 at 24 kHz mono, numbered so a refusal names the block.
    Play { seq: u32, pcm: String },
    /// Clears everything queued for playback.
    FlushPlayback,
}

/// The sidecar's command pipe as the Live audio layer sees it; the id returned is the sidecar command's.
pub trait SidecarPort: Send + Sync {
    fn send(&self, command: LiveCommand) -> BoxFuture<'_, Result<u64, VoiceError>>;
}

impl<W: AsyncWrite + Unpin + Send + 'static> SidecarPort for SidecarClient<W> {
    fn send(&self, command: LiveCommand) -> BoxFuture<'_, Result<u64, VoiceError>> {
        Box::pin(self.send_live(move |id| match command {
            LiveCommand::CaptureStart => Command::LiveCaptureStart { id },
            LiveCommand::CaptureStop => Command::Stop { id },
            LiveCommand::Play { seq, pcm } => Command::LivePlay {
                id,
                seq,
                sample_rate: PLAY_RATE,
                pcm,
            },
            LiveCommand::FlushPlayback => Command::PlayAudioFlush { id },
        }))
    }
}

/// Where the manager's event pump hands the sidecar events Live audio needs; at most one subscriber.
#[derive(Default)]
pub struct LiveRoute {
    slot: Mutex<Option<mpsc::Sender<SidecarEvent>>>,
    /// Set while the queue is full, so an overflow logs once rather than per event.
    dropping: AtomicBool,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl LiveRoute {
    /// Offers an event to the subscriber, if there is one and the event is one it can use. A full
    /// queue drops audio chunks first; the last slots stay free for end, error and exit events.
    pub fn deliver(&self, event: &SidecarEvent) {
        let live = matches!(
            event,
            SidecarEvent::AudioChunk { .. }
                | SidecarEvent::AudioEnd { .. }
                | SidecarEvent::Error { .. }
                | SidecarEvent::Exited
        );
        if !live {
            return;
        }
        let mut slot = lock(&self.slot);
        let Some(subscriber) = slot.as_ref() else {
            return;
        };
        let is_chunk = matches!(event, SidecarEvent::AudioChunk { .. });
        if is_chunk && subscriber.capacity() <= CONTROL_RESERVE {
            self.note_drop();
            return;
        }
        match subscriber.try_send(event.clone()) {
            Ok(()) => self.dropping.store(false, Ordering::Relaxed),
            Err(mpsc::error::TrySendError::Full(_)) => self.note_drop(),
            Err(mpsc::error::TrySendError::Closed(_)) => *slot = None,
        }
    }

    fn note_drop(&self) {
        if !self.dropping.swap(true, Ordering::Relaxed) {
            log::warn!("voice live sidecar event queue is full; dropping events");
        }
    }

    fn subscribe(&self) -> mpsc::Receiver<SidecarEvent> {
        let (sender, receiver) = mpsc::channel(EVENT_QUEUE);
        *lock(&self.slot) = Some(sender);
        receiver
    }

    fn unsubscribe(&self) {
        *lock(&self.slot) = None;
    }
}

/// The route the app's sidecar pump feeds.
pub fn live_route() -> &'static Arc<LiveRoute> {
    static ROUTE: LazyLock<Arc<LiveRoute>> = LazyLock::new(Arc::default);
    &ROUTE
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Idle,
    Starting,
    Streaming,
    Stopped,
    Failed,
}

impl Phase {
    fn is_active(self) -> bool {
        matches!(self, Phase::Starting | Phase::Streaming)
    }
}

enum Item {
    Chunk(Vec<u8>),
    End,
}

struct Shared {
    /// Held while `liveCaptureStart` is sent, so an early error or chunk never beats the id being stored.
    capture_id: AsyncMutex<Option<u64>>,
    phase: watch::Sender<Phase>,
    last_error: Mutex<Option<VoiceError>>,
    play_failed: AtomicBool,
    /// Set while the capture queue is full, so an overflow logs once rather than per chunk.
    capture_overflowed: AtomicBool,
}

impl Shared {
    fn record(&self, error: VoiceError) {
        *lock(&self.last_error) = Some(error);
    }
}

/// `LiveAudio` backed by the speech sidecar; dropping it releases the route and stops a capture still running, but `stop` is the orderly way.
pub struct SidecarAudio {
    port: Arc<dyn SidecarPort>,
    route: Arc<LiveRoute>,
    shared: Arc<Shared>,
    chunks: AsyncMutex<mpsc::Receiver<Item>>,
    pump: JoinHandle<()>,
    /// Feeds the one writer task, so sidecar writes keep call order even when a caller is cancelled.
    writes: mpsc::Sender<WriteRequest>,
    play_seq: AtomicU32,
    /// When the audio sent so far will have finished playing; `None` while nothing is queued.
    playing_until: Mutex<Option<Instant>>,
}

impl SidecarAudio {
    /// Checks the sidecar understands the Live commands and subscribes to its Live events.
    pub async fn connect(
        port: Arc<dyn SidecarPort>,
        route: Arc<LiveRoute>,
    ) -> Result<SidecarAudio, LiveAudioError> {
        let mut events = route.subscribe();
        if let Err(error) = probe(&*port, &mut events).await {
            route.unsubscribe();
            return Err(error);
        }
        let (phase, _) = watch::channel(Phase::Idle);
        let shared = Arc::new(Shared {
            capture_id: AsyncMutex::new(None),
            phase,
            last_error: Mutex::new(None),
            play_failed: AtomicBool::new(false),
            capture_overflowed: AtomicBool::new(false),
        });
        let (chunk_sender, chunk_receiver) = mpsc::channel(CAPTURE_QUEUE);
        let pump = tokio::spawn(demux(events, Arc::clone(&shared), chunk_sender));
        let (writes, queue) = mpsc::channel(WRITE_QUEUE);
        tokio::spawn(write_in_order(Arc::clone(&port), queue));
        Ok(SidecarAudio {
            port,
            route,
            shared,
            chunks: AsyncMutex::new(chunk_receiver),
            pump,
            writes,
            play_seq: AtomicU32::new(0),
            playing_until: Mutex::new(None),
        })
    }

    /// Why the last capture or playback failed, for the error the session reports.
    pub fn last_error(&self) -> Option<VoiceError> {
        lock(&self.shared.last_error).clone()
    }

    fn phase(&self) -> Phase {
        *self.shared.phase.borrow()
    }

    async fn wait_for(&self, timeout: Duration, done: impl Fn(Phase) -> bool) -> Option<Phase> {
        let mut phase = self.shared.phase.subscribe();
        let reached = tokio::time::timeout(timeout, phase.wait_for(|p| done(*p))).await;
        reached.ok().and_then(Result::ok).map(|p| *p)
    }

    /// Books `bytes` of playback and returns how long to wait first so the queue stays under the cap.
    fn reserve_playback(&self, bytes: usize) -> Duration {
        let length =
            Duration::from_micros(bytes as u64 / SAMPLE_BYTES * 1_000_000 / u64::from(PLAY_RATE));
        let now = Instant::now();
        let mut until = lock(&self.playing_until);
        let queued = until.map_or(Duration::ZERO, |t| t.saturating_duration_since(now));
        // A block longer than the cap still goes out when nothing else is queued.
        let wait = if queued.is_zero() {
            Duration::ZERO
        } else {
            (queued + length).saturating_sub(LOCAL_PLAY_CAP)
        };
        *until = Some(now + queued + length);
        wait
    }

    /// Queues one command for the writer task and waits for its result. The line is queued before
    /// the first await, so queue order is call order; dropping this future (a flush or a close
    /// aborting playback) drops only the acknowledgement, and the line is still written whole and in order.
    async fn send_whole(&self, command: LiveCommand) -> Result<u64, VoiceError> {
        let (ack, result) = oneshot::channel();
        self.writes.try_send((command, ack)).map_err(|_| {
            VoiceError::Internal("The speech sidecar write queue is unavailable".to_owned())
        })?;
        result.await.unwrap_or_else(|_| {
            Err(VoiceError::Internal(
                "The speech sidecar write was interrupted".to_owned(),
            ))
        })
    }

    /// Clears the sidecar's playback queue and the local estimate of it.
    async fn flush_now(&self) {
        *lock(&self.playing_until) = None;
        if let Err(error) = self.send_whole(LiveCommand::FlushPlayback).await {
            log::warn!("voice live playAudioFlush failed: {error}");
        }
    }
}

impl Drop for SidecarAudio {
    fn drop(&mut self) {
        self.pump.abort();
        self.route.unsubscribe();
        // A session that died without calling `stop` (a panic) must not leave the microphone open.
        if self.phase().is_active() {
            let (ack, _) = oneshot::channel();
            if let Err(mpsc::error::TrySendError::Full((command, _))) =
                self.writes.try_send((LiveCommand::CaptureStop, ack))
            {
                if let Ok(runtime) = tokio::runtime::Handle::try_current() {
                    let port = Arc::clone(&self.port);
                    runtime.spawn(async move {
                        let _ = port.send(command).await;
                    });
                }
            }
        }
    }
}

/// Writes queued commands one at a time; it ends once the queue is closed and drained.
async fn write_in_order(port: Arc<dyn SidecarPort>, mut queue: mpsc::Receiver<WriteRequest>) {
    while let Some((command, ack)) = queue.recv().await {
        let _ = ack.send(port.send(command).await);
    }
}

/// Sends a harmless playback flush: a sidecar that predates the Live commands rejects the envelope
/// version before it reads the command, and a current one stays silent.
async fn probe(
    port: &dyn SidecarPort,
    events: &mut mpsc::Receiver<SidecarEvent>,
) -> Result<(), LiveAudioError> {
    let probe_id = port
        .send(LiveCommand::FlushPlayback)
        .await
        .map_err(|err| LiveAudioError::Unreachable(err.to_string()))?;
    let window = tokio::time::sleep(PROBE_WINDOW);
    tokio::pin!(window);
    loop {
        tokio::select! {
            () = &mut window => return Ok(()),
            event = events.recv() => match event {
                Some(SidecarEvent::Error { id, error })
                    if (id.is_none() || id == Some(probe_id))
                        && error.to_string().contains("unsupported protocol version") =>
                {
                    return Err(LiveAudioError::SidecarTooOld {
                        required: PROTOCOL_VERSION,
                    });
                }
                Some(SidecarEvent::Exited) | None => {
                    return Err(LiveAudioError::Unreachable(
                        "the speech sidecar stopped".to_owned(),
                    ));
                }
                Some(_) => {}
            },
        }
    }
}

/// Queues one microphone chunk. The last slot belongs to the end marker, so a full queue drops the
/// new chunk (with one warning per overflow) and the reader is never waited on.
fn push_chunk(shared: &Shared, chunks: &mpsc::Sender<Item>, bytes: Vec<u8>) {
    if chunks.capacity() > 1 && chunks.try_send(Item::Chunk(bytes)).is_ok() {
        shared.capture_overflowed.store(false, Ordering::Relaxed);
    } else if !shared.capture_overflowed.swap(true, Ordering::Relaxed) {
        log::warn!("voice live capture queue is full; dropping microphone audio");
    }
}

fn end_capture(
    shared: &Shared,
    chunks: &mpsc::Sender<Item>,
    phase: Phase,
    error: Option<VoiceError>,
) {
    if let Some(error) = error {
        shared.record(error);
    }
    shared.phase.send_replace(phase);
    // A missing marker is covered by `next_chunk` treating an empty queue in a finished phase as done.
    let _ = chunks.try_send(Item::End);
}

async fn demux(
    mut events: mpsc::Receiver<SidecarEvent>,
    shared: Arc<Shared>,
    chunks: mpsc::Sender<Item>,
) {
    while let Some(event) = events.recv().await {
        match event {
            SidecarEvent::AudioChunk { id, pcm, .. } => {
                if *shared.capture_id.lock().await != Some(id) || !shared.phase.borrow().is_active()
                {
                    continue;
                }
                match STANDARD.decode(pcm) {
                    Ok(bytes) => {
                        push_chunk(&shared, &chunks, bytes);
                        shared.phase.send_if_modified(|phase| {
                            let starting = *phase == Phase::Starting;
                            if starting {
                                *phase = Phase::Streaming;
                            }
                            starting
                        });
                    }
                    Err(_) => end_capture(
                        &shared,
                        &chunks,
                        Phase::Failed,
                        Some(VoiceError::Internal(
                            "The speech sidecar sent audio that could not be decoded".to_owned(),
                        )),
                    ),
                }
            }
            SidecarEvent::AudioEnd { id } => {
                if *shared.capture_id.lock().await == Some(id) {
                    end_capture(&shared, &chunks, Phase::Stopped, None);
                }
            }
            SidecarEvent::Error { id, error } => {
                let current = *shared.capture_id.lock().await;
                let capturing = shared.phase.borrow().is_active();
                if capturing && (id.is_none() || id == current) {
                    end_capture(&shared, &chunks, Phase::Failed, Some(error));
                } else if id.is_some() && id != current {
                    // Only playback commands share this pipe, so a foreign id is a playback failure;
                    // a `busy` refusal of a block lands here too and fails the next `play`.
                    shared.record(error);
                    shared.play_failed.store(true, Ordering::Relaxed);
                }
            }
            SidecarEvent::Exited => {
                let error =
                    VoiceError::Internal("The speech sidecar stopped unexpectedly".to_owned());
                if shared.phase.borrow().is_active() {
                    end_capture(&shared, &chunks, Phase::Failed, Some(error));
                } else {
                    shared.record(error);
                }
                shared.play_failed.store(true, Ordering::Relaxed);
                break;
            }
            _ => {}
        }
    }
}

impl LiveAudio for SidecarAudio {
    fn start_capture(&self) -> BoxFuture<'_, Result<(), AudioError>> {
        Box::pin(async move {
            {
                let mut chunks = self.chunks.lock().await;
                while chunks.try_recv().is_ok() {}
            }
            *lock(&self.shared.last_error) = None;
            self.shared.phase.send_replace(Phase::Starting);
            {
                let mut capture_id = self.shared.capture_id.lock().await;
                match self.send_whole(LiveCommand::CaptureStart).await {
                    Ok(id) => *capture_id = Some(id),
                    Err(error) => {
                        self.shared.record(error);
                        self.shared.phase.send_replace(Phase::Failed);
                        return Err(AudioError);
                    }
                }
            }
            // The sidecar sends no acknowledgement: the first chunk or an error answers the start.
            match self.wait_for(START_TIMEOUT, |p| p != Phase::Starting).await {
                Some(Phase::Streaming) => Ok(()),
                Some(_) => Err(AudioError),
                None => {
                    self.shared.record(VoiceError::Internal(
                        "The microphone did not start in time".to_owned(),
                    ));
                    self.shared.phase.send_replace(Phase::Failed);
                    Err(AudioError)
                }
            }
        })
    }

    fn next_chunk(&self) -> BoxFuture<'_, Option<Vec<u8>>> {
        Box::pin(async move {
            let mut chunks = self.chunks.lock().await;
            match chunks.try_recv() {
                Ok(Item::Chunk(bytes)) => return Some(bytes),
                Ok(Item::End) => return None,
                Err(_) => {}
            }
            // The end marker can be consumed already, so an empty queue in a finished phase means done.
            if !self.phase().is_active() {
                return None;
            }
            match chunks.recv().await {
                Some(Item::Chunk(bytes)) => Some(bytes),
                Some(Item::End) | None => None,
            }
        })
    }

    fn play(&self, pcm: Vec<u8>) -> BoxFuture<'_, Result<(), AudioError>> {
        Box::pin(async move {
            if self.shared.play_failed.swap(false, Ordering::Relaxed) {
                return Err(AudioError);
            }
            if pcm.is_empty() {
                return Ok(());
            }
            // Gemini sends audio faster than it plays; waiting here keeps the sidecar's queue under
            // its cap, so the refusal it sends past the cap is a real fault rather than normal flow.
            let wait = self.reserve_playback(pcm.len());
            if !wait.is_zero() {
                tokio::time::sleep(wait).await;
            }
            let command = LiveCommand::Play {
                seq: self.play_seq.fetch_add(1, Ordering::Relaxed),
                pcm: STANDARD.encode(&pcm),
            };
            match self.send_whole(command).await {
                Ok(_) => Ok(()),
                Err(error) => {
                    self.shared.record(error);
                    Err(AudioError)
                }
            }
        })
    }

    fn flush_playback(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move { self.flush_now().await })
    }

    fn stop(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            // A stuck pipe must not hold the session open: both writes share one bound, and each
            // finishes on its own task if it outlasts it.
            let deadline = Instant::now() + STOP_TIMEOUT;
            if tokio::time::timeout_at(deadline, self.flush_now())
                .await
                .is_err()
            {
                log::warn!("voice live playback flush was not written in time");
            }
            if self.phase().is_active() {
                let written =
                    tokio::time::timeout_at(deadline, self.send_whole(LiveCommand::CaptureStop))
                        .await;
                match written {
                    Err(_) => {
                        log::warn!("voice live capture stop was not written in time");
                        self.shared.record(VoiceError::Internal(
                            "The speech sidecar did not accept the microphone stop".to_owned(),
                        ));
                    }
                    Ok(Ok(_)) => {
                        let stopped = self.wait_for(STOP_TIMEOUT, |p| !p.is_active()).await;
                        if stopped.is_none() {
                            // The microphone is treated as released so a stuck sidecar cannot hang the session.
                            log::warn!("voice live capture stop was not confirmed in time");
                            self.shared.record(VoiceError::Internal(
                                "The speech sidecar did not confirm the microphone was released"
                                    .to_owned(),
                            ));
                        }
                    }
                    Ok(Err(error)) => self.shared.record(error),
                }
            }
            *self.shared.capture_id.lock().await = None;
            self.shared.phase.send_replace(Phase::Idle);
        })
    }
}

#[cfg(test)]
#[path = "sidecar_audio.test.rs"]
mod tests;
