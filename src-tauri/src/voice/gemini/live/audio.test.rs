use super::*;

#[test]
fn input_is_regrouped_into_forty_millisecond_frames() {
    assert_eq!(INPUT_CHUNK_BYTES, 1280);
    let mut chunker = InputChunker::new();
    assert!(chunker.push(&[1; 1000]).is_empty());
    let frames = chunker.push(&[2; 1700]);
    assert_eq!(frames.len(), 2);
    assert!(frames.iter().all(|f| f.len() == INPUT_CHUNK_BYTES));
    assert_eq!(&frames[0][..1000], &[1; 1000][..]);
    assert_eq!(chunker.pending_len(), 2700 - 2 * INPUT_CHUNK_BYTES);
}

#[test]
fn output_waits_for_a_hundred_milliseconds_then_releases_whole_samples() {
    assert_eq!(OUTPUT_BLOCK_BYTES, 4800);
    let mut buffer = OutputBuffer::new();
    assert_eq!(buffer.push(&[0; 4000]), None);
    let block = buffer.push(&[0; 801]).expect("enough audio");
    assert_eq!(block.len(), 4800);
    // The odd byte stays so the next block starts on a sample boundary.
    assert_eq!(buffer.finish(), None);
}

#[test]
fn finish_returns_the_tail_without_a_half_sample() {
    let mut buffer = OutputBuffer::new();
    assert_eq!(buffer.push(&[7; 11]), None);
    assert_eq!(buffer.finish().map(|b| b.len()), Some(10));
    assert_eq!(buffer.finish(), None);
}

#[test]
fn clear_drops_audio_queued_before_a_barge_in() {
    let mut buffer = OutputBuffer::new();
    buffer.push(&[1; 100]);
    buffer.clear();
    assert_eq!(buffer.finish(), None);
}

#[tokio::test]
async fn the_fake_streams_capture_until_it_runs_dry_and_then_ends() {
    let audio = FakeAudio::new();
    audio.push_capture(vec![1, 2]);
    assert_eq!(audio.next_chunk().await, None);
    audio.start_capture().await.unwrap();
    assert!(audio.is_capturing());
    assert_eq!(audio.next_chunk().await, Some(vec![1, 2]));
    assert_eq!(audio.next_chunk().await, None);
    assert!(!audio.is_capturing());
}

#[tokio::test]
async fn the_fake_releases_the_microphone_on_stop_and_records_playback() {
    let audio = FakeAudio::new();
    audio.start_capture().await.unwrap();
    audio.play(vec![9, 9]).await.unwrap();
    audio.flush_playback().await;
    audio.stop().await;
    assert!(!audio.is_capturing());
    assert_eq!(audio.played(), vec![vec![9, 9]]);
    assert_eq!((audio.flushes(), audio.stops()), (1, 1));
}

#[tokio::test]
async fn a_failing_device_reports_the_error() {
    let audio = FakeAudio::new();
    audio.fail_start();
    assert_eq!(audio.start_capture().await, Err(AudioError));
    assert!(!audio.is_capturing());
    audio.fail_play();
    assert_eq!(audio.play(vec![1]).await, Err(AudioError));
}
