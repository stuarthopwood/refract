use super::*;

fn http(status: u16, body: &str) -> TransportFailure {
    TransportFailure::Http {
        status,
        body: body.to_owned(),
    }
}

#[test]
fn statuses_map_to_the_contract_errors() {
    let cases = [
        (http(401, ""), GeminiError::InvalidKey),
        (http(403, ""), GeminiError::InvalidKey),
        (
            http(
                400,
                r#"{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#,
            ),
            GeminiError::InvalidKey,
        ),
        (
            http(400, "bad page token"),
            GeminiError::Other { status: 400 },
        ),
        (http(500, ""), GeminiError::Other { status: 500 }),
        (TransportFailure::Network, GeminiError::Offline),
        (TransportFailure::Malformed, GeminiError::MalformedResponse),
    ];
    for (failure, expected) in cases {
        assert_eq!(map_failure(&failure, "k"), expected, "{failure:?}");
    }
}

#[test]
fn a_rate_limit_carries_a_short_reason_without_the_key_or_a_url() {
    let body = format!(
        r#"{{"error":{{"message":"quota hit for sk-secret see https://example.com/x {}"}}}}"#,
        "z".repeat(400)
    );
    let GeminiError::RateLimited { reason } = map_failure(&http(429, &body), "sk-secret") else {
        panic!("expected RateLimited");
    };
    assert!(reason.chars().count() <= 200);
    assert!(!reason.contains("sk-secret"));
    assert!(!reason.contains("example.com"));
    assert!(reason.starts_with("quota hit for <redacted> see"));
}

#[test]
fn a_non_json_rate_limit_body_is_still_truncated() {
    let GeminiError::RateLimited { reason } = map_failure(&http(429, &"y".repeat(900)), "k") else {
        panic!("expected RateLimited");
    };
    assert_eq!(reason.chars().count(), 200);
}

const VOICE_REFUSAL: &str = r#"{"error":{"message":"The requested voice is not available."}}"#;

#[test]
fn a_custom_voice_refusal_naming_the_voice_is_the_tier_error() {
    for status in [400, 403, 404] {
        assert_eq!(
            map_speech_failure(&http(status, VOICE_REFUSAL), "k", true),
            GeminiError::CustomVoiceUnavailable,
            "{status}"
        );
    }
}

#[test]
fn the_same_refusal_without_a_custom_voice_keeps_the_generic_error() {
    assert_eq!(
        map_speech_failure(&http(403, VOICE_REFUSAL), "k", false),
        GeminiError::InvalidKey
    );
    assert_eq!(
        map_speech_failure(&http(404, VOICE_REFUSAL), "k", false),
        GeminiError::Other { status: 404 }
    );
}

#[test]
fn a_custom_voice_failure_that_is_not_about_the_voice_keeps_the_generic_error() {
    assert_eq!(
        map_speech_failure(&http(403, "permission denied"), "k", true),
        GeminiError::InvalidKey
    );
    assert_eq!(
        map_speech_failure(&http(400, "bad request"), "k", true),
        GeminiError::Other { status: 400 }
    );
    assert_eq!(
        map_speech_failure(&http(500, VOICE_REFUSAL), "k", true),
        GeminiError::Other { status: 500 }
    );
    assert_eq!(
        map_speech_failure(&TransportFailure::Network, "k", true),
        GeminiError::Offline
    );
}

#[test]
fn an_invalid_key_is_never_reported_as_a_voice_problem() {
    let body =
        r#"{"error":{"message":"voice request failed","details":[{"reason":"API_KEY_INVALID"}]}}"#;
    assert_eq!(
        map_speech_failure(&http(400, body), "k", true),
        GeminiError::InvalidKey
    );
}

#[test]
fn a_rate_limit_on_a_custom_voice_stays_a_rate_limit() {
    assert!(matches!(
        map_speech_failure(&http(429, VOICE_REFUSAL), "k", true),
        GeminiError::RateLimited { .. }
    ));
}
