use std::sync::Mutex;

use super::*;
use crate::voice::gemini::live::audio::FakeAudio;

#[derive(Default)]
struct Events(Mutex<Vec<LiveEvent>>);

impl LiveEvents for Events {
    fn emit(&self, event: LiveEvent) {
        self.0.lock().unwrap().push(event);
    }
}

impl Events {
    fn drops(&self) -> usize {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    LiveEvent::Notice {
                        kind: LiveNoticeKind::PlaybackDropped,
                        ..
                    }
                )
            })
            .count()
    }
}

fn player(audio: &FakeAudio) -> (Player, Arc<Events>) {
    let events = Arc::new(Events::default());
    let player = Player::new(Arc::new(audio.clone()), events.clone(), "s1".to_owned());
    (player, events)
}

async fn settle() {
    for _ in 0..80 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn a_full_queue_drops_the_overflow_and_announces_it_once_per_turn() {
    let audio = FakeAudio::new();
    audio.hold_play();
    let (mut player, events) = player(&audio);

    // No yield between calls, so the task has taken nothing and exactly the queue cap fits.
    for _ in 0..QUEUE_CHUNKS + 4 {
        player.enqueue(&[1; 100]);
    }
    assert_eq!(events.drops(), 1);

    player.next_turn();
    player.enqueue(&[1; 100]);
    player.enqueue(&[1; 100]);
    assert_eq!(events.drops(), 2);

    audio.release_play();
    settle().await;
    assert_eq!(audio.played().len(), QUEUE_CHUNKS);
}

#[tokio::test]
async fn a_late_failure_from_an_older_turn_does_not_announce_again() {
    let audio = FakeAudio::new();
    audio.hold_play();
    audio.fail_play();
    let (mut player, events) = player(&audio);
    player.enqueue(&[1; 100]);
    // The turn-0 chunk is inside the device, still waiting.
    settle().await;

    player.next_turn();
    for _ in 0..QUEUE_CHUNKS + 2 {
        player.enqueue(&[1; 100]);
    }
    assert_eq!(events.drops(), 1);

    audio.release_play();
    tokio::time::timeout(std::time::Duration::from_secs(5), settle())
        .await
        .unwrap();
    assert_eq!(events.drops(), 1);
}

#[tokio::test]
async fn a_block_that_does_not_fit_is_dropped_whole_from_the_first_chunk_that_misses() {
    let audio = FakeAudio::new();
    audio.hold_play();
    let (player, events) = player(&audio);
    for _ in 0..QUEUE_CHUNKS - 1 {
        player.enqueue(&[1; 100]);
    }

    player.enqueue(&vec![2; PLAY_CHUNK_BYTES * 3]);
    assert_eq!(events.drops(), 1);

    audio.release_play();
    settle().await;
    let played = audio.played();
    assert_eq!(played.len(), QUEUE_CHUNKS);
    assert_eq!(played.last().unwrap().len(), PLAY_CHUNK_BYTES);
}

#[tokio::test]
async fn a_flush_abandons_everything_queued_so_nothing_plays_after_it() {
    let audio = FakeAudio::new();
    audio.hold_play();
    let (player, _events) = player(&audio);
    player.enqueue(&[1]);
    player.enqueue(&[2]);
    player.enqueue(&[3]);
    // The first chunk is now inside the device, the other two wait in the queue.
    settle().await;

    player.flush().await;
    player.enqueue(&[9]);
    audio.release_play();
    settle().await;

    assert_eq!(audio.flushes(), 1);
    assert_eq!(audio.played(), vec![vec![9]]);
}

#[tokio::test]
async fn a_flush_reaches_the_device_even_while_the_queue_is_full() {
    let audio = FakeAudio::new();
    audio.hold_play();
    let (player, _events) = player(&audio);
    for _ in 0..QUEUE_CHUNKS + 2 {
        player.enqueue(&[1; 100]);
    }

    player.flush().await;

    assert_eq!(audio.flushes(), 1);
}
