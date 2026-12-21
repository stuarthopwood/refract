use super::*;

#[test]
fn a_synthetic_stateful_id_is_accepted_verbatim() {
    let id = CustomVoiceId::parse("voice_test000000001").unwrap();
    assert_eq!(id.as_str(), "voice_test000000001");
    assert!(CustomVoiceId::parse(&format!("voice_{}", "a".repeat(64))).is_ok());
    assert!(CustomVoiceId::parse("voice_a-b_C9").is_ok());
}

#[test]
fn malformed_ids_are_refused() {
    let too_long = format!("voice_{}", "a".repeat(65));
    for raw in [
        "",
        "voice_",
        too_long.as_str(),
        "voice_has space",
        "Voice_abc",
        "voice-abc",
        "abc",
        "https://example.com/voice_abc",
        "voice_../x",
        "voice_a/b",
        "voice_é",
        "voice_a\0b",
        " voice_abc",
        "voice_abc\n",
    ] {
        assert_eq!(
            CustomVoiceId::parse(raw).unwrap_err(),
            VoiceIdError::Malformed,
            "{raw:?}"
        );
    }
}

#[test]
fn a_stateless_key_is_refused_with_its_own_error() {
    for raw in ["voicekey_abc", "voicekey_", "voicekey_a b"] {
        assert_eq!(
            CustomVoiceId::parse(raw).unwrap_err(),
            VoiceIdError::Stateless,
            "{raw:?}"
        );
    }
}

#[test]
fn the_messages_name_voice_and_refuse_voicekey() {
    assert!(VoiceIdError::Malformed.message().contains("voice_"));
    let stateless = VoiceIdError::Stateless.message();
    assert!(stateless.contains("voicekey_") && stateless.contains("not accepted"));
}

#[test]
fn prebuilt_names_are_short_and_url_safe() {
    assert!(is_prebuilt_name("Kore"));
    assert!(is_prebuilt_name("Sound-Voice_2"));
    for name in ["", "a b", "a/b", "é", &"a".repeat(65)] {
        assert!(!is_prebuilt_name(name), "{name:?}");
    }
}

#[test]
fn a_custom_voice_id_or_voice_key_is_never_a_prebuilt_name() {
    for name in ["voice_x", "voice_", "voicekey_x", "voicekey_"] {
        assert!(!is_prebuilt_name(name), "{name:?}");
        assert!(is_custom_id(name), "{name:?}");
    }
    assert!(is_prebuilt_name("voice"));
    assert!(is_prebuilt_name("Voice_x"));
    assert!(!is_custom_id("Kore"));
}
