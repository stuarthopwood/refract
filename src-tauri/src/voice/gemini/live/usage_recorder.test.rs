use std::sync::atomic::{AtomicU32, Ordering};

use super::*;

#[derive(Debug, Clone, PartialEq)]
enum Call {
    Start(VoiceMode, VoiceProvider, String),
    Update(u32, f64, VoiceCounts),
    Finish(u32, f64, VoiceCounts, RowEndReason),
}

#[derive(Default)]
struct FakeRows {
    calls: Mutex<Vec<Call>>,
    next: AtomicU32,
}

impl FakeRows {
    fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }
}

impl VoiceRows for Arc<FakeRows> {
    type Row = u32;

    fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> u32 {
        self.calls
            .lock()
            .unwrap()
            .push(Call::Start(mode, provider, model.to_owned()));
        self.next.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn update(&self, row: u32, audio_seconds: f64, counts: VoiceCounts) {
        self.calls
            .lock()
            .unwrap()
            .push(Call::Update(row, audio_seconds, counts));
    }

    fn finish(&self, row: u32, audio_seconds: f64, counts: VoiceCounts, reason: RowEndReason) {
        self.calls
            .lock()
            .unwrap()
            .push(Call::Finish(row, audio_seconds, counts, reason));
    }
}

fn sink() -> (RecorderSink<Arc<FakeRows>>, Arc<FakeRows>) {
    let rows = Arc::new(FakeRows::default());
    (RecorderSink::new(rows.clone()), rows)
}

fn counts(input_audio: u64, output_text: u64) -> VoiceCounts {
    VoiceCounts {
        input_audio,
        output_text,
        ..VoiceCounts::default()
    }
}

fn progress(audio_seconds: f64, counts: VoiceCounts) -> UsageProgress {
    UsageProgress {
        audio_seconds,
        counts,
    }
}

fn record(end_reason: EndReason) -> UsageRecord {
    UsageRecord {
        session_id: "AIza-test-key-123 hello transcript".to_owned(),
        model: "gemini-live-test".to_owned(),
        started_at: 1_000,
        ended_at: 4_500,
        input_audio_seconds: 2.0,
        output_audio_seconds: 1.0,
        input_tokens: 9,
        output_tokens: 9,
        total_tokens: 18,
        end_reason,
    }
}

#[test]
fn a_session_opens_one_live_gemini_row_for_its_model() {
    let (sink, rows) = sink();
    sink.started("gemini-live-test");
    sink.progress(progress(1.0, counts(1, 0)));
    sink.progress(progress(2.0, counts(2, 0)));
    let starts = rows
        .calls()
        .into_iter()
        .filter(|call| matches!(call, Call::Start(..)))
        .collect::<Vec<_>>();
    assert_eq!(
        starts,
        [Call::Start(
            VoiceMode::Live,
            VoiceProvider::Gemini,
            "gemini-live-test".to_owned()
        )]
    );
}

#[test]
fn each_usage_frame_updates_the_same_row_with_its_counts_and_seconds() {
    let (sink, rows) = sink();
    sink.started("m");
    sink.progress(progress(1.5, counts(10, 3)));
    sink.progress(progress(4.0, counts(25, 8)));
    assert_eq!(
        rows.calls()[1..],
        [
            Call::Update(1, 1.5, counts(10, 3)),
            Call::Update(1, 4.0, counts(25, 8)),
        ]
    );
}

#[test]
fn a_normal_stop_finishes_once_with_the_normal_reason_and_the_session_length() {
    let (sink, rows) = sink();
    sink.started("m");
    sink.progress(progress(1.0, counts(10, 3)));
    sink.record(record(EndReason::User)).unwrap();
    sink.abandoned();
    assert_eq!(
        rows.calls()[2..],
        [Call::Finish(1, 3.5, counts(10, 3), RowEndReason::Normal)]
    );
}

#[test]
fn idle_and_limit_ends_keep_their_own_reasons() {
    for (reason, expected) in [
        (EndReason::IdleTimeout, RowEndReason::IdleClose),
        (EndReason::Limit, RowEndReason::Limit),
    ] {
        let (sink, rows) = sink();
        sink.started("m");
        sink.record(record(reason)).unwrap();
        assert!(matches!(rows.calls()[1], Call::Finish(_, _, _, got) if got == expected));
    }
}

#[test]
fn an_error_run_finishes_once_with_the_error_reason() {
    let (sink, rows) = sink();
    sink.started("m");
    sink.record(record(EndReason::Error)).unwrap();
    sink.abandoned();
    let finishes = rows.calls()[1..].to_vec();
    assert_eq!(
        finishes,
        [Call::Finish(
            1,
            3.5,
            VoiceCounts::default(),
            RowEndReason::Error
        )]
    );
}

#[test]
fn a_session_that_panics_before_reporting_is_closed_once_with_the_error_reason_and_its_last_counts()
{
    let (sink, rows) = sink();
    sink.started("m");
    sink.progress(progress(6.0, counts(40, 2)));
    sink.abandoned();
    sink.abandoned();
    assert_eq!(
        rows.calls()[2..],
        [Call::Finish(1, 6.0, counts(40, 2), RowEndReason::Error)]
    );
}

#[test]
fn a_poisoned_lock_does_not_stop_the_abandon_from_closing_the_row() {
    let (sink, rows) = sink();
    sink.started("m");
    let sink = Arc::new(sink);
    let crashed = sink.clone();
    let _ = std::thread::spawn(move || {
        let _held = crashed.open.lock().unwrap();
        panic!("a thread died holding the row");
    })
    .join();
    sink.abandoned();
    assert_eq!(
        rows.calls()[1..],
        [Call::Finish(
            1,
            0.0,
            VoiceCounts::default(),
            RowEndReason::Error
        )]
    );
}

#[test]
fn the_only_text_a_row_receives_is_the_model_label_never_the_session_id_or_transcript() {
    let (sink, rows) = sink();
    sink.started("gemini-live-test");
    sink.progress(progress(1.0, counts(1, 1)));
    sink.record(record(EndReason::User)).unwrap();
    assert_eq!(
        rows.calls(),
        [
            Call::Start(
                VoiceMode::Live,
                VoiceProvider::Gemini,
                "gemini-live-test".to_owned()
            ),
            Call::Update(1, 1.0, counts(1, 1)),
            Call::Finish(1, 3.5, counts(1, 1), RowEndReason::Normal),
        ]
    );
}
