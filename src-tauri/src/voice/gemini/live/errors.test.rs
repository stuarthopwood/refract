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

#[test]
fn a_1011_close_reason_never_reaches_the_failure_text_or_code() {
    let reason = "RESOURCE_EXHAUSTED quota for key AIzaFAKEKEY123 on project p-42";
    let outcome = classify_close(Some(1011), reason, true, "Orus", "AIzaFAKEKEY123");
    let CloseOutcome::Fail(failure) = outcome else {
        panic!("expected a failure");
    };
    for text in [
        failure.message(),
        failure.code().to_owned(),
        format!("{failure:?}"),
    ] {
        assert!(!text.contains("AIzaFAKEKEY123"), "{text}");
        assert!(!text.contains("p-42"), "{text}");
        assert!(!text.contains("RESOURCE_EXHAUSTED"), "{text}");
        assert!(!text.contains(reason), "{text}");
    }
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
