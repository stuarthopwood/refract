use super::*;

fn catalog() -> Vec<String> {
    ["Puck", "Orus", "Kore"].map(str::to_owned).to_vec()
}

#[test]
fn an_unset_voice_is_orus_not_kore() {
    assert_eq!(DEFAULT_REPLIES_VOICE, "Orus");
}

#[test]
fn a_listed_prebuilt_name_and_a_saved_custom_id_are_spoken_as_saved() {
    let list = catalog();
    assert_eq!(
        resolve_speak_voice("Puck", &[], Some(&list)),
        ("Puck", None)
    );
    assert_eq!(
        resolve_speak_voice("voice_mine", &["voice_mine"], Some(&list)),
        ("voice_mine", None)
    );
}

#[test]
fn a_saved_custom_id_of_the_longest_valid_length_is_spoken_as_saved() {
    let longest = format!("voice_{}", "a".repeat(64));
    assert_eq!(
        resolve_speak_voice(&longest, &[longest.as_str()], Some(&catalog())),
        (longest.as_str(), None)
    );
}

#[test]
fn a_custom_id_one_character_too_long_is_spoken_as_orus_as_malformed() {
    let too_long = format!("voice_{}", "a".repeat(65));
    assert_eq!(
        resolve_speak_voice(&too_long, &[too_long.as_str()], None),
        ("Orus", Some(VoiceFallback::Malformed))
    );
}

#[test]
fn with_no_list_held_a_well_formed_name_is_used_as_is() {
    assert_eq!(resolve_speak_voice("Zephyr", &[], None), ("Zephyr", None));
}

#[test]
fn a_malformed_voice_is_spoken_as_orus_with_that_reason() {
    let too_long = "a".repeat(65);
    for stored in ["", "a b", "a/b", too_long.as_str(), "voice_a b"] {
        assert_eq!(
            resolve_speak_voice(stored, &["voice_a b"], None),
            ("Orus", Some(VoiceFallback::Malformed)),
            "{stored:?}"
        );
    }
}

#[test]
fn a_custom_id_that_is_not_saved_is_spoken_as_orus_with_that_reason() {
    assert_eq!(
        resolve_speak_voice("voice_gone", &["voice_other"], None),
        ("Orus", Some(VoiceFallback::UnsavedCustom))
    );
}

#[test]
fn a_voice_key_is_spoken_as_orus_even_if_it_sits_in_the_saved_voices() {
    assert_eq!(
        resolve_speak_voice("voicekey_x", &["voicekey_x"], Some(&catalog())),
        ("Orus", Some(VoiceFallback::CredentialLike))
    );
}

#[test]
fn a_prebuilt_name_missing_from_the_held_list_is_spoken_as_orus_with_that_reason() {
    assert_eq!(
        resolve_speak_voice("Charon", &[], Some(&catalog())),
        ("Orus", Some(VoiceFallback::NotInCatalog))
    );
}

#[test]
fn the_log_line_holds_the_reason_and_never_the_voice() {
    for (stored, why) in [
        ("voicekey_x", VoiceFallback::CredentialLike),
        ("voice_x", VoiceFallback::UnsavedCustom),
        ("Charon", VoiceFallback::NotInCatalog),
        ("a b", VoiceFallback::Malformed),
    ] {
        let line = fallback_log_line(why);
        assert!(line.contains(why.reason()), "{line}");
        assert!(!line.contains(stored), "{line}");
    }
}
