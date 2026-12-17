use super::*;
use crate::store::voice_turns::VoiceRole::{Model, User};

fn buffer() -> TurnBuffer {
    TurnBuffer::new("live-1")
}

fn texts(flushed: &Flushed) -> Vec<(VoiceRole, &str, i64)> {
    flushed
        .written
        .iter()
        .map(|t| (t.role, t.text.as_str(), t.at))
        .collect()
}

#[tokio::test]
async fn chunks_join_into_one_turn_per_speaker_in_arrival_order() {
    let sink = FakeVoiceTurnSink::default();
    let mut turns = buffer();
    turns.push(User, "what is ", 10);
    turns.push(User, "on today", 11);
    turns.push(Model, "Two ", 20);
    turns.push(Model, "meetings.", 21);
    let flushed = turns.flush(&sink).await;
    assert_eq!(
        texts(&flushed),
        vec![(User, "what is on today", 10), (Model, "Two meetings.", 20)]
    );
    assert!(flushed
        .written
        .iter()
        .all(|t| t.live_session_id == "live-1"));
}

#[tokio::test]
async fn a_speaker_who_interrupts_keeps_both_sides_in_order() {
    let sink = FakeVoiceTurnSink::default();
    let mut turns = buffer();
    turns.push(Model, "Your first", 1);
    turns.push(User, "stop", 2);
    turns.push(Model, "Sorry", 3);
    let flushed = turns.flush(&sink).await;
    let order: Vec<_> = flushed.written.iter().map(|t| t.role).collect();
    assert_eq!(order, vec![Model, User, Model]);
}

#[tokio::test]
async fn empty_and_blank_text_writes_nothing() {
    let sink = FakeVoiceTurnSink::default();
    let mut turns = buffer();
    turns.push(User, "", 1);
    turns.push(Model, "  \n", 2);
    let flushed = turns.flush(&sink).await;
    assert_eq!(flushed, Flushed::default());
    assert!(sink.turns.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_flush_empties_the_buffer_so_the_next_turn_starts_clean() {
    let sink = FakeVoiceTurnSink::default();
    let mut turns = buffer();
    turns.push(User, "first", 1);
    turns.flush(&sink).await;
    turns.push(User, "second", 5);
    let flushed = turns.flush(&sink).await;
    assert_eq!(texts(&flushed), vec![(User, "second", 5)]);
    assert_eq!(sink.turns.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn a_store_failure_is_counted_and_later_turns_still_save() {
    let sink = FakeVoiceTurnSink::default();
    *sink.fail_text.lock().unwrap() = Some("lost".to_owned());
    let mut turns = buffer();
    turns.push(User, "lost", 1);
    turns.push(Model, "kept", 2);
    let flushed = turns.flush(&sink).await;
    assert_eq!(flushed.failed, 1);
    assert_eq!(texts(&flushed), vec![(Model, "kept", 2)]);
}

#[tokio::test]
async fn the_real_store_receives_turns_through_the_sink_trait() {
    let dir = tempfile::tempdir().unwrap();
    let store = crate::store::voice_turns::VoiceTurnStore::new(dir.path());
    let mut turns = buffer();
    turns.push(User, "hello", 1);
    turns.flush(&store).await;
    let saved = store.read("live-1").await.unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].text, "hello");
}

#[tokio::test]
async fn a_turn_is_capped_at_32_kb_keeping_the_head_on_a_character_boundary() {
    let sink = FakeVoiceTurnSink::default();
    let mut turns = buffer();
    turns.push(Model, &"a".repeat(30 * 1024 + 1), 1);
    // "é" is two bytes and one byte of room is left, so the cut backs up to a whole character.
    turns.push(Model, &"é".repeat(4 * 1024), 2);
    let flushed = turns.flush(&sink).await;

    assert_eq!(flushed.written.len(), 1);
    let text = &flushed.written[0].text;
    assert_eq!(text.len(), 32 * 1024 - 1);
    assert!(text.starts_with("aaaa") && text.ends_with('é'));
}

#[tokio::test]
async fn the_cap_resets_after_a_flush() {
    let sink = FakeVoiceTurnSink::default();
    let mut turns = buffer();
    turns.push(User, &"x".repeat(40 * 1024), 1);
    turns.flush(&sink).await;
    turns.push(User, "next", 2);
    let flushed = turns.flush(&sink).await;
    assert_eq!(texts(&flushed), vec![(User, "next", 2)]);
}
