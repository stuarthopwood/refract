use super::*;

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

fn secs(n: u64) -> Duration {
    Duration::from_secs(n)
}

fn with_handle(handle: &str) -> Resumption {
    let mut resumption = Resumption::new();
    resumption.handle_update(Duration::ZERO, Some(handle), true);
    resumption
}

#[test]
fn a_handle_is_kept_only_when_resumable() {
    let mut resumption = Resumption::new();
    resumption.handle_update(Duration::ZERO, Some("h1"), false);
    assert_eq!(resumption.handle(Duration::ZERO), None);

    resumption.handle_update(Duration::ZERO, Some("h1"), true);
    assert_eq!(resumption.handle(Duration::ZERO), Some("h1"));
}

#[test]
fn a_non_resumable_update_discards_the_old_handle() {
    let mut resumption = with_handle("h1");
    resumption.handle_update(secs(1), None, false);
    assert_eq!(resumption.handle(secs(1)), None);
}

#[test]
fn an_update_without_a_new_handle_keeps_the_old_one() {
    let mut resumption = with_handle("h1");
    resumption.handle_update(secs(1), None, true);
    resumption.handle_update(secs(2), Some(""), true);
    assert_eq!(resumption.handle(secs(2)), Some("h1"));
}

#[test]
fn the_latest_handle_replaces_the_previous_one() {
    let mut resumption = with_handle("h1");
    resumption.handle_update(secs(5), Some("h2"), true);
    assert_eq!(resumption.handle(secs(5)), Some("h2"));
}

#[test]
fn a_dropped_socket_retries_after_250_ms_then_1_s_then_3_s_and_then_ends() {
    let mut resumption = with_handle("h1");
    assert_eq!(
        resumption.begin(secs(10), Trigger::Dropped),
        Step::Connect { after: ms(250) }
    );
    assert_eq!(
        resumption.attempt_failed(secs(11)),
        Step::Connect { after: secs(1) }
    );
    assert_eq!(
        resumption.attempt_failed(secs(12)),
        Step::Connect { after: secs(3) }
    );
    assert_eq!(
        resumption.attempt_failed(secs(16)),
        Step::End(ResumeEnd::Exhausted)
    );
    resumption.old_socket_closed();
    assert_eq!(
        resumption.start_attempt(secs(16)),
        Err(AttemptBlocked::NotReconnecting)
    );
}

#[test]
fn a_go_away_reconnects_at_once_and_falls_back_to_the_backoff() {
    let mut resumption = with_handle("h1");
    let go_away = Trigger::GoAway {
        time_left: secs(30),
    };
    assert_eq!(
        resumption.begin(secs(100), go_away),
        Step::Connect {
            after: Duration::ZERO
        }
    );
    assert_eq!(
        resumption.attempt_failed(secs(101)),
        Step::Connect { after: ms(250) }
    );
}

#[test]
fn a_go_away_ends_when_the_next_attempt_would_land_after_time_left() {
    let mut resumption = with_handle("h1");
    let go_away = Trigger::GoAway { time_left: ms(500) };
    assert_eq!(
        resumption.begin(secs(100), go_away),
        Step::Connect {
            after: Duration::ZERO
        }
    );
    assert_eq!(
        resumption.attempt_failed(secs(100) + ms(400)),
        Step::End(ResumeEnd::DeadlineMissed)
    );
}

#[test]
fn a_go_away_with_no_time_left_ends_without_connecting() {
    let mut resumption = with_handle("h1");
    let go_away = Trigger::GoAway {
        time_left: Duration::ZERO,
    };
    assert_eq!(
        resumption.begin(secs(1), go_away),
        Step::End(ResumeEnd::DeadlineMissed)
    );
}

#[test]
fn reconnect_waits_for_the_old_socket_to_close() {
    let mut resumption = with_handle("h1");
    resumption.begin(secs(1), Trigger::Dropped);
    assert_eq!(
        resumption.start_attempt(secs(1)),
        Err(AttemptBlocked::OldSocketOpen)
    );

    resumption.old_socket_closed();
    assert_eq!(resumption.start_attempt(secs(1)), Ok("h1".to_owned()));
}

#[test]
fn an_attempt_cannot_start_outside_a_reconnect_cycle() {
    let resumption = with_handle("h1");
    assert_eq!(
        resumption.start_attempt(secs(1)),
        Err(AttemptBlocked::NotReconnecting)
    );
}

#[test]
fn no_handle_ends_the_session_as_a_limit_without_trying() {
    let mut resumption = Resumption::new();
    assert_eq!(
        resumption.begin(secs(1), Trigger::Dropped),
        Step::End(ResumeEnd::NoHandle)
    );
}

#[test]
fn an_expired_handle_ends_instead_of_reconnecting() {
    let mut resumption = with_handle("h1");
    assert_eq!(resumption.handle(HANDLE_TTL - ms(1)), Some("h1"));
    assert_eq!(resumption.handle(HANDLE_TTL), None);
    assert_eq!(
        resumption.begin(HANDLE_TTL, Trigger::Dropped),
        Step::End(ResumeEnd::HandleExpired)
    );
}

#[test]
fn a_handle_that_expires_while_waiting_blocks_the_attempt() {
    let mut resumption = with_handle("h1");
    resumption.begin(HANDLE_TTL - ms(100), Trigger::Dropped);
    resumption.old_socket_closed();
    assert_eq!(
        resumption.start_attempt(HANDLE_TTL),
        Err(AttemptBlocked::Ended(ResumeEnd::HandleExpired))
    );
}

#[test]
fn a_successful_reconnect_gives_the_next_drop_a_fresh_backoff() {
    let mut resumption = with_handle("h1");
    resumption.begin(secs(1), Trigger::Dropped);
    resumption.attempt_failed(secs(2));
    resumption.connected();

    assert_eq!(
        resumption.begin(secs(60), Trigger::Dropped),
        Step::Connect { after: ms(250) }
    );
}

#[test]
fn debug_output_never_shows_the_handle() {
    let resumption = with_handle("secret-handle-value");
    assert!(!format!("{resumption:?}").contains("secret-handle-value"));
}

fn pcm(len: usize, fill: u8) -> Vec<u8> {
    vec![fill; len]
}

#[test]
fn the_gap_buffer_holds_two_seconds_of_16_khz_audio() {
    assert_eq!(GAP_BUFFER_BYTES, 16_000 * 2 * 2);
    assert_eq!(GAP_BUFFER, secs(2));
}

#[test]
fn the_gap_buffer_returns_audio_oldest_first_and_empties() {
    let mut gap = GapBuffer::new();
    gap.push(pcm(3_200, 1));
    gap.push(pcm(3_200, 2));
    assert_eq!(gap.len_bytes(), 6_400);

    assert_eq!(gap.drain(), vec![pcm(3_200, 1), pcm(3_200, 2)]);
    assert_eq!(gap.len_bytes(), 0);
    assert!(gap.drain().is_empty());
}

#[test]
fn the_gap_buffer_keeps_only_the_newest_two_seconds() {
    let mut gap = GapBuffer::new();
    for fill in 0..30u8 {
        gap.push(pcm(3_200, fill));
    }
    assert_eq!(gap.len_bytes(), GAP_BUFFER_BYTES);

    let chunks = gap.drain();
    assert_eq!(chunks.len(), 20);
    assert_eq!(chunks.first().unwrap(), &pcm(3_200, 10));
    assert_eq!(chunks.last().unwrap(), &pcm(3_200, 29));
}

#[test]
fn the_gap_buffer_trims_a_partly_old_chunk_on_a_sample_boundary() {
    let mut gap = GapBuffer::new();
    gap.push(pcm(GAP_BUFFER_BYTES, 1));
    gap.push(pcm(1_001, 2));
    assert!(gap.len_bytes() <= GAP_BUFFER_BYTES);

    let chunks = gap.drain();
    assert_eq!(chunks[0].len() % 2, 0);
    assert_eq!(chunks.last().unwrap(), &pcm(1_001, 2));
}

#[test]
fn one_oversized_chunk_is_cut_to_the_newest_two_seconds_of_itself() {
    let mut gap = GapBuffer::new();
    gap.push(pcm(GAP_BUFFER_BYTES + 3_200, 7));
    assert_eq!(gap.len_bytes(), GAP_BUFFER_BYTES);
}
