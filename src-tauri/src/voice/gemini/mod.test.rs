use super::*;

const SECRET: &str = "sk-very-secret-key";

#[test]
fn the_key_never_shows_in_debug_output() {
    let key = ApiKey::new(SECRET).unwrap();
    assert!(!format!("{key:?}").contains(SECRET));
    assert_eq!(key.expose(), SECRET);
}

#[test]
fn no_error_prints_the_key() {
    let errors = [
        GeminiError::MissingKey,
        GeminiError::InvalidKey,
        GeminiError::Offline,
        GeminiError::RateLimited {
            reason: "slow down".to_owned(),
        },
        GeminiError::Other { status: 500 },
        GeminiError::MalformedResponse,
        GeminiError::ClientSetup,
        GeminiError::KeyStore,
    ];
    for error in errors {
        assert!(!format!("{error}").contains(SECRET));
        assert!(!format!("{error:?}").contains(SECRET));
    }
}

#[test]
fn a_key_is_trimmed_and_bounded_and_free_of_control_characters() {
    assert_eq!(ApiKey::new("  abc  ").unwrap().expose(), "abc");
    assert!(ApiKey::new("   ").is_err());
    assert!(ApiKey::new(&"k".repeat(513)).is_err());
    assert!(ApiKey::new(&"k".repeat(512)).is_ok());
    assert!(ApiKey::new("ab\ncd").is_err());
}

#[test]
fn each_error_has_its_contract_code() {
    assert_eq!(GeminiError::MissingKey.code(), "gemini_missing_key");
    assert_eq!(GeminiError::InvalidKey.code(), "gemini_invalid_key");
    assert_eq!(GeminiError::Offline.code(), "gemini_offline");
    assert_eq!(
        GeminiError::RateLimited {
            reason: String::new()
        }
        .code(),
        "gemini_rate_limited"
    );
    assert_eq!(GeminiError::Other { status: 502 }.code(), "gemini_error");
    assert_eq!(GeminiError::MalformedResponse.code(), "gemini_error");
    assert_eq!(GeminiError::ClientSetup.code(), "gemini_error");
    assert_eq!(GeminiError::KeyStore.code(), "keystore_unavailable");
    assert_eq!(
        GeminiError::VoiceListNotLoaded.code(),
        "gemini_voice_list_not_loaded"
    );
}

#[test]
fn wire_values_are_lowercase() {
    assert_eq!(
        serde_json::to_string(&VoiceMode::Dictation).unwrap(),
        "\"dictation\""
    );
    assert_eq!(
        serde_json::to_string(&VoiceProvider::Gemini).unwrap(),
        "\"gemini\""
    );
    assert_eq!(
        serde_json::to_string(&ThinkingLevel::default()).unwrap(),
        "\"minimal\""
    );
}
