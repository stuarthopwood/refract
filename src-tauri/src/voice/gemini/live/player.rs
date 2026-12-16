// Reply playback on its own task behind a bounded queue, so the conversation loop never waits on
// the speaker: a full queue drops audio (one notice per turn) instead of stalling stop, the socket
// or the microphone.
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

use super::audio::{LiveAudio, PLAY_CHUNK_BYTES};
use super::session::{LiveEvent, LiveEvents, LiveNoticeKind};

/// Chunks that may wait for the device; about 11 s of reply at full size.
const QUEUE_CHUNKS: usize = 16;

struct Chunk {
    /// The flush generation it was queued in; a later flush makes it stale.
    epoch: u64,
    turn: u64,
    pcm: Vec<u8>,
}

/// Announces dropped audio once per model turn, whichever side noticed the drop first.
struct Notifier {
    events: Arc<dyn LiveEvents>,
    session_id: String,
    /// Highest turn announced, plus one; zero means none yet.
    announced_through: AtomicU64,
}

impl Notifier {
    fn dropped(&self, turn: u64) {
        let marker = turn + 1;
        // A late failure from an older turn finds a higher marker and stays silent.
        if self.announced_through.fetch_max(marker, Ordering::Relaxed) < marker {
            log::warn!("voice playback dropped audio");
            self.events.emit(LiveEvent::Notice {
                session_id: self.session_id.clone(),
                kind: LiveNoticeKind::PlaybackDropped,
                message: "Some of the reply could not be played.".to_owned(),
            });
        }
    }
}

pub(super) struct Player {
    audio: Arc<dyn LiveAudio>,
    queue: mpsc::Sender<Chunk>,
    epoch: watch::Sender<u64>,
    notifier: Arc<Notifier>,
    turn: u64,
    task: JoinHandle<()>,
}

async fn run(
    audio: Arc<dyn LiveAudio>,
    mut queue: mpsc::Receiver<Chunk>,
    mut epoch: watch::Receiver<u64>,
    notifier: Arc<Notifier>,
) {
    while let Some(Chunk {
        epoch: queued_in,
        turn,
        pcm,
    }) = queue.recv().await
    {
        // A flush abandons a chunk waiting for the device, and any chunk queued before it, so
        // nothing of an interrupted reply is heard again.
        let flushed = async {
            let _ = epoch.wait_for(|now| *now != queued_in).await;
        };
        tokio::select! {
            biased;
            () = flushed => {}
            played = audio.play(pcm) => {
                if played.is_err() {
                    notifier.dropped(turn);
                }
            }
        }
    }
}

impl Player {
    /// Starts the playback task; call inside the tokio runtime.
    pub(super) fn new(
        audio: Arc<dyn LiveAudio>,
        events: Arc<dyn LiveEvents>,
        session_id: String,
    ) -> Self {
        let (queue, receiver) = mpsc::channel(QUEUE_CHUNKS);
        let (epoch, epoch_receiver) = watch::channel(0);
        let notifier = Arc::new(Notifier {
            events,
            session_id,
            announced_through: AtomicU64::new(0),
        });
        let task = tokio::spawn(run(
            audio.clone(),
            receiver,
            epoch_receiver,
            notifier.clone(),
        ));
        Self {
            audio,
            queue,
            epoch,
            notifier,
            turn: 0,
            task,
        }
    }

    /// Queues a block in device-sized chunks without waiting; what does not fit is dropped.
    pub(super) fn enqueue(&self, block: &[u8]) {
        let epoch = *self.epoch.borrow();
        for pcm in block.chunks(PLAY_CHUNK_BYTES) {
            let chunk = Chunk {
                epoch,
                turn: self.turn,
                pcm: pcm.to_vec(),
            };
            if self.queue.try_send(chunk).is_err() {
                self.notifier.dropped(self.turn);
                return;
            }
        }
    }

    /// Barge-in: everything queued or waiting is abandoned, then the device queue is cleared.
    pub(super) async fn flush(&self) {
        self.epoch.send_modify(|epoch| *epoch += 1);
        self.audio.flush_playback().await;
    }

    /// The next model turn may announce a drop again.
    pub(super) fn next_turn(&mut self) {
        self.turn += 1;
    }

    /// Ends playback before the device is stopped, so no block lands after the stop.
    pub(super) fn close(&self) {
        self.task.abort();
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[cfg(test)]
#[path = "player.test.rs"]
mod tests;
