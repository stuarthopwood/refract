use super::*;
use crate::voice::gemini::live::clock::FakeClock;

fn secs(n: u64) -> Duration {
    Duration::from_secs(n)
}

fn keepalive() -> (FakeClock, Keepalive) {
    let clock = FakeClock::new();
    let keepalive = Keepalive::new(Arc::new(clock.clone()));
    (clock, keepalive)
}

#[test]
fn ten_minutes_of_silence_send_a_frame_every_five_seconds_and_never_reach_the_limit() {
    let (clock, mut keepalive) = keepalive();
    let mut sent_at = vec![Duration::ZERO];
    for _ in 0..600 {
        clock.advance(secs(1));
        if keepalive.due().is_some() {
            sent_at.push(clock.now());
        }
    }
    sent_at.push(clock.now());

    let expected: Vec<Duration> = (0..=120).map(|n| secs(n * 5)).collect();
    assert_eq!(&sent_at[..121], expected.as_slice());
    let longest_gap = sent_at.windows(2).map(|w| w[1] - w[0]).max().unwrap();
    assert!(longest_gap < INACTIVITY_LIMIT, "gap {longest_gap:?}");
    assert!(longest_gap <= SILENCE_INTERVAL);
}

#[test]
fn nothing_is_due_before_five_seconds() {
    let (clock, mut keepalive) = keepalive();
    clock.advance(Duration::from_millis(4_999));
    assert!(keepalive.due().is_none());
    assert_eq!(keepalive.time_until_due(), Duration::from_millis(1));
    clock.advance(Duration::from_millis(1));
    assert!(keepalive.due().is_some());
}

#[test]
fn a_pong_does_not_count_as_activity() {
    let (clock, mut keepalive) = keepalive();
    clock.advance(secs(4));
    keepalive.record(Traffic::Pong);
    clock.advance(secs(1));
    assert!(keepalive.due().is_some());
}

#[test]
fn a_server_message_does_not_count_as_activity() {
    let (clock, mut keepalive) = keepalive();
    clock.advance(secs(4));
    keepalive.record(Traffic::ServerMessage);
    clock.advance(secs(1));
    assert!(keepalive.due().is_some());
}

#[test]
fn a_client_message_restarts_the_quiet_period() {
    let (clock, mut keepalive) = keepalive();
    for _ in 0..30 {
        clock.advance(secs(4));
        keepalive.record(Traffic::ClientMessage);
        assert!(keepalive.due().is_none());
    }
    assert_eq!(keepalive.time_until_due(), SILENCE_INTERVAL);
}

#[test]
fn the_silence_frame_is_one_hundred_milliseconds_of_zeroed_pcm16() {
    let (clock, mut keepalive) = keepalive();
    clock.advance(secs(5));
    let frame = keepalive.due().unwrap();
    assert_eq!(frame.len(), 16_000 * 2 / 10);
    assert!(frame.iter().all(|&byte| byte == 0));
}

#[test]
fn a_frame_sent_by_due_restarts_the_quiet_period() {
    let (clock, mut keepalive) = keepalive();
    clock.advance(secs(5));
    assert!(keepalive.due().is_some());
    assert!(keepalive.due().is_none());
    assert_eq!(keepalive.time_until_due(), SILENCE_INTERVAL);
}
