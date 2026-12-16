use super::*;

#[test]
fn local_use_is_stored_as_a_free_local_row_for_each_mode() {
    for mode in [VoiceMode::Dictation, VoiceMode::Replies] {
        let r = local_record(mode, 900);
        assert_eq!(r.mode, mode);
        assert_eq!(r.provider, VoiceProvider::Local);
        assert_eq!(r.model, "local");
        assert!((r.audio_seconds - 0.9).abs() < 1e-9, "{}", r.audio_seconds);
        assert_eq!(r.counts, VoiceCounts::default());
        assert_eq!(r.reason, EndReason::Normal);
    }
}

#[test]
fn audio_length_converts_from_milliseconds_to_seconds() {
    assert_eq!(local_record(VoiceMode::Dictation, 0).audio_seconds, 0.0);
    assert_eq!(local_record(VoiceMode::Dictation, 1500).audio_seconds, 1.5);
    assert_eq!(
        local_record(VoiceMode::Replies, 3_600_000).audio_seconds,
        3600.0
    );
}
