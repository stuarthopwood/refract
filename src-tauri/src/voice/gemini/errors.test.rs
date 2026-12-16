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
