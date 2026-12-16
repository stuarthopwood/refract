// Live audio through the speech sidecar: it owns the microphone and the speaker, so Gemini Live
// shares the device handling dictation and spoken replies already use. The session loop regroups
// capture into 40 ms frames and reply audio into playback blocks, so this layer forwards bytes as they come.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use refract_voice::protocol::Command;
use tokio::io::AsyncWrite;
use tokio::sync::{mpsc, watch, Mutex as AsyncMutex};
use tokio::task::JoinHandle;

use super::audio::{AudioError, LiveAudio, LiveAudioError};
use super::clock::BoxFuture;
use crate::voice::error::VoiceError;
use crate::voice::sidecar::{SidecarClient, SidecarEvent};

/// The first sidecar protocol version that can stream capture and take raw playback.
pub const MIN_STREAMING_VERSION: u32 = 4;

const HELLO_TIMEOUT: Duration = Duration::from_secs(2);
const START_TIMEOUT: Duration = Duration::from_secs(5);
const STOP_TIMEOUT: Duration = Duration::from_secs(1);

/// What the Live audio layer asks the sidecar to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveCommand {
    Hello,
    CaptureStream,
    CaptureStreamStop,
    /// Base64 PCM16 at 24 kHz mono.
    PlayPcm(String),
    PlayStop,
}

/// The sidecar's command pipe as the Live audio layer sees it; the id returned is the sidecar command's.
pub trait SidecarPort: Send + Sync {
    fn send(&self, command: LiveCommand) -> BoxFuture<'_, Result<u64, VoiceError>>;
}

impl<W: AsyncWrite + Unpin + Send + 'static> SidecarPort for SidecarClient<W> {
    fn send(&self, command: LiveCommand) -> BoxFuture<'_, Result<u64, VoiceError>> {
        Box::pin(self.send_live(move |id| match command {
            LiveCommand::Hello => Command::Hello,
            LiveCommand::CaptureStream => Command::CaptureStream { id },
            LiveCommand::CaptureStreamStop => Command::CaptureStreamStop { id },
            LiveCommand::PlayPcm(pcm) => Command::PlayPcm { id, pcm },
            LiveCommand::PlayStop => Command::PlayStop { id },
        }))
    }
}

/// Where the manager's event pump hands the sidecar events Live audio needs; at most one subscriber.
#[derive(Default)]
pub struct LiveRoute {
    slot: Mutex<Option<mpsc::UnboundedSender<SidecarEvent>>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl LiveRoute {
    /// Offers an event to the subscriber, if there is one and the event is one it can use.
    pub fn deliver(&self, event: &SidecarEvent) {
        let live = matches!(
            event,
            SidecarEvent::Hello { .. }
                | SidecarEvent::CaptureStreaming { .. }
                | SidecarEvent::CaptureChunk { .. }
                | SidecarEvent::CaptureStreamStopped { .. }
                | SidecarEvent::Error { .. }
                | SidecarEvent::Exited
        );
        if !live {
            return;
        }
        let mut slot = lock(&self.slot);
        if let Some(subscriber) = slot.as_ref() {
            if subscriber.send(event.clone()).is_err() {
                *slot = None;
            }
        }
    }

    fn subscribe(&self) -> mpsc::UnboundedReceiver<SidecarEvent> {
        let (sender, receiver) = mpsc::unbounded_channel();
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
    /// Held while `captureStream` is sent, so an early error or chunk never beats the id being stored.
    capture_id: AsyncMutex<Option<u64>>,
    phase: watch::Sender<Phase>,
    last_error: Mutex<Option<VoiceError>>,
    play_failed: AtomicBool,
}

impl Shared {
    fn record(&self, error: VoiceError) {
        *lock(&self.last_error) = Some(error);
    }
}

/// `LiveAudio` backed by the speech sidecar; dropping it releases the route but not the microphone, so call `stop` first.
pub struct SidecarAudio {
    port: Arc<dyn SidecarPort>,
    route: Arc<LiveRoute>,
    shared: Arc<Shared>,
    chunks: AsyncMutex<mpsc::UnboundedReceiver<Item>>,
    pump: JoinHandle<()>,
}

impl SidecarAudio {
    /// Asks the sidecar its protocol version and subscribes to its Live events.
    pub async fn connect(
        port: Arc<dyn SidecarPort>,
        route: Arc<LiveRoute>,
    ) -> Result<SidecarAudio, LiveAudioError> {
        let mut events = route.subscribe();
        let handshake = tokio::time::timeout(HELLO_TIMEOUT, handshake(&*port, &mut events)).await;
        match handshake {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                route.unsubscribe();
                return Err(error);
            }
            Err(_) => {
                route.unsubscribe();
                return Err(LiveAudioError::Unresponsive);
            }
        }
        let (phase, _) = watch::channel(Phase::Idle);
        let shared = Arc::new(Shared {
            capture_id: AsyncMutex::new(None),
            phase,
            last_error: Mutex::new(None),
            play_failed: AtomicBool::new(false),
        });
        let (chunk_sender, chunk_receiver) = mpsc::unbounded_channel();
        let pump = tokio::spawn(demux(events, Arc::clone(&shared), chunk_sender));
        Ok(SidecarAudio {
            port,
            route,
            shared,
            chunks: AsyncMutex::new(chunk_receiver),
            pump,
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
}

impl Drop for SidecarAudio {
    fn drop(&mut self) {
        self.pump.abort();
        self.route.unsubscribe();
    }
}

async fn handshake(
    port: &dyn SidecarPort,
    events: &mut mpsc::UnboundedReceiver<SidecarEvent>,
) -> Result<(), LiveAudioError> {
    let hello_id = port
        .send(LiveCommand::Hello)
        .await
        .map_err(|err| LiveAudioError::Unreachable(err.to_string()))?;
    while let Some(event) = events.recv().await {
        match event {
            SidecarEvent::Hello { version } if version >= MIN_STREAMING_VERSION => return Ok(()),
            SidecarEvent::Hello { version } => {
                return Err(LiveAudioError::SidecarTooOld {
                    found: Some(version),
                })
            }
            // A sidecar that predates `hello` rejects the envelope version before it reads the command.
            SidecarEvent::Error { id, error }
                if (id.is_none() || id == Some(hello_id))
                    && error.to_string().contains("unsupported protocol version") =>
            {
                return Err(LiveAudioError::SidecarTooOld { found: None });
            }
            SidecarEvent::Exited => {
                return Err(LiveAudioError::Unreachable(
                    "the speech sidecar stopped".to_owned(),
                ))
            }
            _ => {}
        }
    }
    Err(LiveAudioError::Unreachable(
        "the speech sidecar stopped".to_owned(),
    ))
}

fn end_capture(
    shared: &Shared,
    chunks: &mpsc::UnboundedSender<Item>,
    phase: Phase,
    error: Option<VoiceError>,
) {
    if let Some(error) = error {
        shared.record(error);
    }
    shared.phase.send_replace(phase);
    let _ = chunks.send(Item::End);
}

async fn demux(
    mut events: mpsc::UnboundedReceiver<SidecarEvent>,
    shared: Arc<Shared>,
    chunks: mpsc::UnboundedSender<Item>,
) {
    while let Some(event) = events.recv().await {
        match event {
            SidecarEvent::CaptureStreaming { id } => {
                if *shared.capture_id.lock().await == Some(id) {
                    shared.phase.send_if_modified(|phase| {
                        let starting = *phase == Phase::Starting;
                        if starting {
                            *phase = Phase::Streaming;
                        }
                        starting
                    });
                }
            }
            SidecarEvent::CaptureChunk { id, pcm, .. } => {
                if *shared.capture_id.lock().await != Some(id) || !shared.phase.borrow().is_active()
                {
                    continue;
                }
                match STANDARD.decode(pcm) {
                    Ok(bytes) => {
                        let _ = chunks.send(Item::Chunk(bytes));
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
            SidecarEvent::CaptureStreamStopped { .. } => {
                end_capture(&shared, &chunks, Phase::Stopped, None);
            }
            SidecarEvent::Error { id, error } => {
                let current = *shared.capture_id.lock().await;
                let capturing = shared.phase.borrow().is_active();
                if capturing && (id.is_none() || id == current) {
                    end_capture(&shared, &chunks, Phase::Failed, Some(error));
                } else if id.is_some() && id != current {
                    // Only playback commands share this pipe, so a foreign id is a playback failure.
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
                match self.port.send(LiveCommand::CaptureStream).await {
                    Ok(id) => *capture_id = Some(id),
                    Err(error) => {
                        self.shared.record(error);
                        self.shared.phase.send_replace(Phase::Failed);
                        return Err(AudioError);
                    }
                }
            }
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
            match self
                .port
                .send(LiveCommand::PlayPcm(STANDARD.encode(&pcm)))
                .await
            {
                Ok(_) => Ok(()),
                Err(error) => {
                    self.shared.record(error);
                    Err(AudioError)
                }
            }
        })
    }

    fn flush_playback(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if let Err(error) = self.port.send(LiveCommand::PlayStop).await {
                log::warn!("voice live playStop failed: {error}");
            }
        })
    }

    fn stop(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if let Err(error) = self.port.send(LiveCommand::PlayStop).await {
                log::warn!("voice live playStop failed: {error}");
            }
            if self.phase().is_active() {
                match self.port.send(LiveCommand::CaptureStreamStop).await {
                    Ok(_) => {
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
                    Err(error) => self.shared.record(error),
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
