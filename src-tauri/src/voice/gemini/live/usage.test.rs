use super::*;

fn metadata(prompt: u64, response: u64, total: u64) -> UsageMetadata {
    UsageMetadata {
        prompt_token_count: prompt,
        response_token_count: response,
        total_token_count: total,
        counts: VoiceCounts::default(),
    }
}

fn tracker() -> UsageTracker {
    UsageTracker::new("live-1", "gemini-live-model", 1_000)
}

#[test]
fn a_record_carries_session_model_times_audio_seconds_tokens_and_reason() {
    let mut usage = tracker();
    usage.add_input_audio(64_000);
    usage.add_output_audio(96_000);
    usage.apply(&metadata(120, 80, 200));
    let record = usage.finish(61_000, EndReason::User);
    assert_eq!(
        record,
        UsageRecord {
            session_id: "live-1".into(),
            model: "gemini-live-model".into(),
            started_at: 1_000,
            ended_at: 61_000,
            input_audio_seconds: 2.0,
            output_audio_seconds: 2.0,
            input_tokens: 120,
            output_tokens: 80,
            total_tokens: 200,
            end_reason: EndReason::User,
        }
    );
}

#[test]
fn the_newest_usage_frame_replaces_the_last_one_on_a_connection() {
    let mut usage = tracker();
    usage.apply(&metadata(10, 5, 15));
    usage.apply(&metadata(30, 15, 45));
    let record = usage.finish(2_000, EndReason::Limit);
    assert_eq!(
        (
            record.input_tokens,
            record.output_tokens,
            record.total_tokens
        ),
        (30, 15, 45)
    );
}

#[test]
fn tokens_add_up_across_a_resumed_connection() {
    let mut usage = tracker();
    usage.apply(&metadata(100, 50, 150));
    usage.connection_closed();
    usage.apply(&metadata(20, 10, 30));
    let record = usage.finish(2_000, EndReason::User);
    assert_eq!(
        (
            record.input_tokens,
            record.output_tokens,
            record.total_tokens
        ),
        (120, 60, 180)
    );
}

#[test]
fn a_session_with_no_usage_frame_reports_zero_tokens() {
    let record = tracker().finish(2_000, EndReason::Error);
    assert_eq!(
        (
            record.input_tokens,
            record.output_tokens,
            record.total_tokens
        ),
        (0, 0, 0)
    );
    assert_eq!(record.end_reason, EndReason::Error);
}

#[test]
fn end_reasons_use_the_words_the_renderer_shows() {
    let words: Vec<_> = [
        EndReason::User,
        EndReason::IdleTimeout,
        EndReason::Limit,
        EndReason::Error,
    ]
    .iter()
    .map(|reason| serde_json::to_value(reason).unwrap())
    .collect();
    assert_eq!(
        words,
        vec!["user", "idle-timeout", "limit", "error"]
            .into_iter()
            .map(serde_json::Value::from)
            .collect::<Vec<_>>()
    );
}

#[test]
fn the_record_holds_only_numbers_ids_and_the_reason_never_text() {
    let record = tracker().finish(2_000, EndReason::User);
    let json = serde_json::to_value(&record).unwrap();
    let mut keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(
        keys,
        vec![
            "endReason",
            "endedAt",
            "inputAudioSeconds",
            "inputTokens",
            "model",
            "outputAudioSeconds",
            "outputTokens",
            "sessionId",
            "startedAt",
            "totalTokens",
        ]
    );
}

#[test]
fn the_sink_receives_exactly_one_record() {
    let sink = FakeUsageSink::default();
    assert!(report(&sink, tracker().finish(2_000, EndReason::User)));
    assert_eq!(sink.records.lock().unwrap().len(), 1);
}

#[test]
fn a_sink_failure_is_reported_as_false_and_never_panics_or_fails_the_session() {
    let sink = FakeUsageSink {
        fail: true,
        ..Default::default()
    };
    assert!(!report(&sink, tracker().finish(2_000, EndReason::User)));
}
