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

fn detail_of(status: u16, body: &str) -> FailureDetail {
    FailureDetail::from_failure(&http(status, body), "sk-secret")
}

#[test]
fn every_http_status_keeps_its_status_and_a_safe_reason() {
    for status in [400, 403, 404, 500, 503] {
        let detail = detail_of(status, r#"{"error":{"message":"Model is overloaded"}}"#);
        assert_eq!(detail.status, Some(status));
        assert_eq!(
            detail.reason.as_deref(),
            Some("Model is overloaded"),
            "{status}"
        );
    }
}

#[test]
fn a_reason_is_dropped_when_nothing_printable_is_left() {
    assert_eq!(detail_of(500, "").reason, None);
    assert_eq!(detail_of(500, "\u{0}\u{7}  \n").reason, None);
    assert_eq!(
        detail_of(500, "https://example.com/only-a-url").reason,
        None
    );
    assert_eq!(detail_of(500, r#"{"error":{"code":500}}"#).reason, None);
}

#[test]
fn a_reason_never_carries_the_key_a_url_or_more_than_200_characters() {
    let body = format!(
        r#"{{"error":{{"message":"bad sk-secret at https://x.test/a?key=sk-secret {}"}}}}"#,
        "w".repeat(400)
    );
    let reason = detail_of(500, &body).reason.unwrap();
    assert!(reason.chars().count() <= 200);
    assert!(!reason.contains("sk-secret") && !reason.contains("x.test"));
}

#[test]
fn a_network_failure_has_no_status() {
    assert_eq!(
        FailureDetail::from_failure(&TransportFailure::Network, "k"),
        FailureDetail::default()
    );
}

#[test]
fn a_message_names_the_model_the_status_and_googles_reason() {
    let failed = FailedCall::unsent(GeminiError::Other { status: 500 }, "gemini-x-1")
        .with_detail(detail_of(500, r#"{"error":{"message":"Internal error!"}}"#));
    assert_eq!(
        failed.message(),
        "Gemini returned an error (status 500). Model gemini-x-1. Google said: Internal error."
    );
}

#[test]
fn an_invalid_key_message_still_reports_its_status() {
    let failed = FailedCall::unsent(GeminiError::InvalidKey, "gemini-x-1").with_detail(detail_of(
        403,
        r#"{"error":{"message":"Permission denied"}}"#,
    ));
    let message = failed.message();
    assert!(
        message.starts_with("Google rejected the Gemini API key."),
        "{message}"
    );
    assert!(
        message.contains("Model gemini-x-1, status 403."),
        "{message}"
    );
}

#[test]
fn an_offline_message_says_no_connection_and_names_the_model() {
    let failed = FailedCall::unsent(GeminiError::Offline, "gemini-x-1");
    assert_eq!(
        failed.message(),
        "Could not reach Google. Check your connection. Model gemini-x-1, no connection."
    );
}

#[test]
fn a_client_side_failure_names_neither_model_nor_status() {
    let failed = FailedCall::unsent(GeminiError::MissingKey, "gemini-x-1");
    assert_eq!(failed.message(), "Add a Gemini API key in Settings.");
}

#[test]
fn an_invalid_model_id_is_left_out_of_the_message() {
    let failed = FailedCall::unsent(GeminiError::Other { status: 500 }, "../other")
        .with_detail(detail_of(500, ""));
    assert_eq!(failed.message(), "Gemini returned an error (status 500).");
}

#[test]
fn the_wire_fields_leave_out_an_invalid_model_and_keep_the_status_and_reason() {
    let fields = detail_fields("../x", &detail_of(500, r#"{"error":{"message":"boom"}}"#));
    assert!(!fields.contains_key("model"));
    assert_eq!(fields["status"], serde_json::json!(500));
    assert_eq!(fields["reason"], serde_json::json!("boom"));
}

#[test]
fn the_wire_fields_carry_model_status_and_reason_when_all_are_known() {
    let fields = detail_fields(
        "gemini-x-1",
        &detail_of(503, r#"{"error":{"message":"busy"}}"#),
    );
    assert_eq!(fields["model"], serde_json::json!("gemini-x-1"));
    assert_eq!(fields["status"], serde_json::json!(503));
    assert_eq!(fields["reason"], serde_json::json!("busy"));
    assert_eq!(fields.len(), 3);
}

#[test]
fn the_wire_fields_are_empty_when_nothing_is_known() {
    assert!(detail_fields("", &FailureDetail::default()).is_empty());
    assert!(status_reason_fields(&FailureDetail::default()).is_empty());
}

#[test]
fn status_and_reason_fields_never_include_a_model() {
    let fields = status_reason_fields(&detail_of(404, r#"{"error":{"message":"gone"}}"#));
    assert_eq!(fields.len(), 2);
    assert!(!fields.contains_key("model"));
}
