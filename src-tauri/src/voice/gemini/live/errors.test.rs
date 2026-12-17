use super::*;

fn http(status: u16) -> TransportFailure {
    TransportFailure::Http {
        status,
        body: String::new(),
    }
}

fn close(code: u16, reason: &str, after_setup: bool) -> CloseOutcome {
    classify_close(Some(code), reason, after_setup, "Orus", "sk-secret")
}

fn code_of(outcome: CloseOutcome) -> &'static str {
    match outcome {
        CloseOutcome::Fail(failure) => failure.code(),
        other => panic!("expected a failure, got {other:?}"),
    }
}

#[test]
fn upgrade_statuses_map_to_the_gemini_codes() {
    let cases = [
        (http(401), "gemini_invalid_key"),
        (http(403), "gemini_invalid_key"),
        (http(429), "gemini_rate_limited"),
        (http(500), "gemini_error"),
        (TransportFailure::Network, "gemini_offline"),
    ];
    for (failure, code) in cases {
        assert_eq!(upgrade_failure(&failure, "sk-secret").code(), code);
    }
}

#[test]
fn normal_closes_and_drops_are_not_failures() {
    assert_eq!(close(1000, "", true), CloseOutcome::Normal);
    assert_eq!(close(1005, "", true), CloseOutcome::Normal);
    assert_eq!(
        classify_close(None, "", true, "Orus", "k"),
        CloseOutcome::Reconnect
    );
    assert_eq!(close(1006, "", true), CloseOutcome::Reconnect);
}

#[test]
fn close_1007_after_setup_rejects_the_voice() {
    let outcome = close(1007, "invalid voice", true);
    assert_eq!(code_of(outcome.clone()), "gemini_voice_rejected");
    let CloseOutcome::Fail(failure) = outcome else {
        unreachable!()
    };
    assert!(failure.message().contains("Orus"));
    assert_eq!(code_of(close(1007, "bad payload", false)), "gemini_error");
}

#[test]
fn close_1008_separates_credentials_from_inactivity() {
    assert_eq!(
        code_of(close(1008, "Request had invalid credentials", true)),
        "gemini_invalid_key"
    );
    assert_eq!(
        close(1008, "Session closed due to inactivity", true),
        CloseOutcome::End(LiveEnd::IdleTimeout)
    );
    assert_eq!(
        code_of(close(1008, "Duplicate session", true)),
        "gemini_error"
    );
}

#[test]
fn close_1011_separates_quota_from_a_resumable_drop() {
    assert_eq!(
        code_of(close(1011, "RESOURCE_EXHAUSTED: quota", true)),
        "gemini_rate_limited"
    );
    assert_eq!(
        close(1011, "Maximum session duration reached", true),
        CloseOutcome::Reconnect
    );
}

#[test]
fn no_message_contains_the_key_or_a_url() {
    let outcomes = [
        close(1011, "quota for sk-secret see https://example.com/x", true),
        close(1008, "bad credentials sk-secret", true),
        close(1007, "sk-secret", true),
    ];
    for outcome in outcomes {
        let CloseOutcome::Fail(failure) = outcome else {
            panic!("expected a failure");
        };
        let text = failure.message();
        assert!(!text.contains("sk-secret"), "{text}");
        assert!(!text.contains("example.com"), "{text}");
    }
}

fn failed(outcome: CloseOutcome) -> LiveFailure {
    match outcome {
        CloseOutcome::Fail(failure) => failure,
        other => panic!("expected a failure, got {other:?}"),
    }
}

#[test]
fn a_quota_close_names_its_code_and_redacts_the_key_in_the_sentence() {
    let reason = "RESOURCE_EXHAUSTED quota for key AIzaFAKEKEY123 on project p-42";
    let failure = failed(classify_close(
        Some(1011),
        reason,
        true,
        "Orus",
        "AIzaFAKEKEY123",
    ));

    let shown = failure.shown_detail("gemini-live-x");
    assert_eq!(shown.status, Some(1011));
    assert_eq!(shown.model.as_deref(), Some("gemini-live-x"));
    assert_eq!(
        shown.reason.as_deref(),
        Some("RESOURCE_EXHAUSTED quota for key <redacted> on project p-42")
    );
    assert!(failure.message().contains("<redacted>"));
    assert!(!failure.message().contains("AIzaFAKEKEY123"));
    assert!(!format!("{failure:?}").contains("AIzaFAKEKEY123"));
    assert_eq!(failure.code(), "gemini_rate_limited");
}

#[test]
fn an_other_close_names_the_close_code_and_a_redacted_reason() {
    let failure = failed(classify_close(
        Some(1008),
        "Duplicate session AIzaFAKEKEY123 https://example.com/x",
        true,
        "Orus",
        "AIzaFAKEKEY123",
    ));

    let shown = failure.shown_detail("gemini-live-x");
    assert_eq!(shown.status, Some(1008));
    assert_eq!(
        shown.reason.as_deref(),
        Some("Duplicate session <redacted>")
    );
}

#[test]
fn a_voice_rejection_keeps_its_close_code_and_reason() {
    let failure = failed(close(1007, "voice not found", true));
    let shown = failure.shown_detail("gemini-live-x");
    assert_eq!(shown.status, Some(1007));
    assert_eq!(shown.reason.as_deref(), Some("voice not found"));
}

#[test]
fn an_upgrade_refusal_carries_its_status_and_reason() {
    let body = r#"{"error":{"message":"API key not valid. sk-secret"}}"#;
    let failure = upgrade_failure(
        &TransportFailure::Http {
            status: 400,
            body: body.to_owned(),
        },
        "sk-secret",
    );
    let shown = failure.shown_detail("gemini-live-x");
    assert_eq!(shown.status, Some(400));
    assert_eq!(
        shown.reason.as_deref(),
        Some("API key not valid. <redacted>")
    );
}

#[test]
fn a_failure_that_never_reached_google_names_no_model_status_or_reason() {
    for failure in [
        LiveFailure::missing_key(),
        LiveFailure::Gemini(GeminiError::KeyStore),
        LiveFailure::Gemini(GeminiError::ClientSetup),
        LiveFailure::LocalUnavailable,
        LiveFailure::AgentGone,
    ] {
        assert_eq!(
            failure.shown_detail("gemini-live-x"),
            ShownDetail::default(),
            "{failure:?}"
        );
    }
}

#[test]
fn an_unusable_model_id_is_left_out() {
    let failure = failed(close(1008, "Duplicate session", true));
    assert_eq!(failure.shown_detail("not a model!").model, None);
}

#[test]
fn the_typed_extras_have_their_codes_and_texts() {
    assert_eq!(
        LiveFailure::LocalUnavailable.code(),
        "live_local_unavailable"
    );
    assert_eq!(
        LiveFailure::LocalUnavailable.message(),
        "Local Live isn't available yet."
    );
    assert_eq!(LiveFailure::missing_key().code(), "gemini_missing_key");
}

#[test]
fn end_reasons_use_the_wire_spelling() {
    let spelled: Vec<_> = [
        LiveEnd::User,
        LiveEnd::IdleTimeout,
        LiveEnd::Limit,
        LiveEnd::Error,
    ]
    .into_iter()
    .map(LiveEnd::as_str)
    .collect();
    assert_eq!(spelled, ["user", "idle-timeout", "limit", "error"]);
}
