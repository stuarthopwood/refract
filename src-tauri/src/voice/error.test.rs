use super::*;

#[test]
fn every_sidecar_code_keeps_its_wire_name() {
    let pairs = [
        (ErrorCode::ModelMissing, "model_missing"),
        (ErrorCode::ModelCorrupt, "model_corrupt"),
        (ErrorCode::MicUnavailable, "mic_unavailable"),
        (ErrorCode::MicDisconnected, "mic_disconnected"),
        (ErrorCode::MicSilent, "mic_silent"),
        (ErrorCode::Busy, "busy"),
        (ErrorCode::Internal, "internal"),
    ];
    for (code, wire) in pairs {
        let wire_from_serde = serde_json::to_value(code).unwrap();
        assert_eq!(wire_from_serde, wire);
        let err = VoiceError::from_sidecar(code, "m".to_owned());
        assert_eq!(err.code(), wire);
        assert_eq!(err.to_string(), "m");
    }
}

#[test]
fn app_only_failures_use_the_contract_names() {
    assert_eq!(
        VoiceError::VoiceDisabled(String::new()).code(),
        "voice-disabled"
    );
    assert_eq!(
        VoiceError::InsufficientSpace(String::new()).code(),
        "insufficient-space"
    );
    assert_eq!(VoiceError::Network(String::new()).code(), "network");
    assert_eq!(
        VoiceError::NotPersonalAgent(String::new()).code(),
        "not-personal-agent"
    );
    assert_eq!(
        VoiceError::RepliesDisabled(String::new()).code(),
        "replies-disabled"
    );
    assert_eq!(
        VoiceError::RecordingActive(String::new()).code(),
        "recording-active"
    );
}
