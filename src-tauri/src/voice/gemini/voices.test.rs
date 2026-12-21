use std::sync::Mutex;

use super::*;

const KEY: &str = "sk-secret";

/// Serves queued answers in order and records every request the client makes.
struct Fake {
    pages: Mutex<Vec<Result<RawVoicePage, TransportFailure>>>,
    gets: Mutex<Vec<Result<RawVoice, TransportFailure>>>,
    tokens: Mutex<Vec<Option<String>>>,
    ids: Mutex<Vec<String>>,
}

impl Fake {
    fn with_pages(pages: Vec<Result<RawVoicePage, TransportFailure>>) -> Self {
        Self {
            pages: Mutex::new(pages),
            gets: Mutex::new(Vec::new()),
            tokens: Mutex::new(Vec::new()),
            ids: Mutex::new(Vec::new()),
        }
    }

    fn with_gets(gets: Vec<Result<RawVoice, TransportFailure>>) -> Self {
        let fake = Self::with_pages(Vec::new());
        *fake.gets.lock().unwrap() = gets;
        fake
    }

    fn requests(&self) -> usize {
        self.tokens.lock().unwrap().len() + self.ids.lock().unwrap().len()
    }
}

impl VoicesTransport for &Fake {
    async fn list_prebuilt_page(
        &self,
        _key: &ApiKey,
        page_token: Option<&str>,
    ) -> Result<RawVoicePage, TransportFailure> {
        self.tokens
            .lock()
            .unwrap()
            .push(page_token.map(str::to_owned));
        self.pages.lock().unwrap().remove(0)
    }

    async fn get_voice(&self, _key: &ApiKey, id: &str) -> Result<RawVoice, TransportFailure> {
        self.ids.lock().unwrap().push(id.to_owned());
        self.gets.lock().unwrap().remove(0)
    }
}

fn voices(fake: &Fake) -> GeminiVoices<&Fake> {
    GeminiVoices::new(ApiKey::new(KEY).unwrap(), fake)
}

fn page(fixture: &str) -> RawVoicePage {
    serde_json::from_str(fixture).unwrap()
}

fn http(status: u16, body: &str) -> TransportFailure {
    TransportFailure::Http {
        status,
        body: body.to_owned(),
    }
}

fn single(id: &str, next: Option<&str>) -> RawVoicePage {
    RawVoicePage {
        voices: vec![RawVoice {
            id: Some(id.to_owned()),
            display_name: Some(id.to_owned()),
            description: None,
        }],
        next_page_token: next.map(str::to_owned),
    }
}

#[tokio::test]
async fn pages_are_followed_in_api_order_with_the_token_on_the_second_call() {
    let fake = Fake::with_pages(vec![
        Ok(page(include_str!("fixtures/voices_list_page1.json"))),
        Ok(page(include_str!("fixtures/voices_list_page2.json"))),
    ]);
    let list = voices(&fake).list_prebuilt().await.unwrap();
    let ids: Vec<&str> = list.iter().map(|v| v.id.as_str()).collect();
    assert_eq!(ids, ["Zephyr", "Puck", "Charon", "Kore", "Fenrir"]);
    assert_eq!(
        *fake.tokens.lock().unwrap(),
        [None, Some("page-two".to_owned())]
    );
}

#[tokio::test]
async fn a_descriptor_is_present_or_none_and_the_label_falls_back_to_the_id() {
    let fake = Fake::with_pages(vec![
        Ok(page(include_str!("fixtures/voices_list_page1.json"))),
        Ok(page(include_str!("fixtures/voices_list_page2.json"))),
    ]);
    let list = voices(&fake).list_prebuilt().await.unwrap();
    let by_id = |id: &str| list.iter().find(|v| v.id == id).unwrap();
    assert_eq!(
        by_id("Zephyr").descriptor.as_deref(),
        Some("Bright, upbeat and clear.")
    );
    assert_eq!(by_id("Charon").descriptor, None);
    assert_eq!(by_id("Kore").descriptor, None);
    assert_eq!(by_id("Fenrir").descriptor, None);
    assert_eq!(by_id("Fenrir").display_name, "Fenrir");
}

#[tokio::test]
async fn entries_with_no_id_or_an_unsafe_id_are_skipped() {
    let fake = Fake::with_pages(vec![Ok(page(include_str!(
        "fixtures/voices_list_page2.json"
    )))]);
    let list = voices(&fake).list_prebuilt().await.unwrap();
    let ids: Vec<&str> = list.iter().map(|v| v.id.as_str()).collect();
    assert_eq!(ids, ["Kore", "Fenrir"]);
}

#[tokio::test]
async fn a_custom_voice_id_or_voice_key_in_the_catalog_is_skipped() {
    let fake = Fake::with_pages(vec![Ok(page(
        r#"{"voices":[{"id":"Kore"},{"id":"voice_x"},{"id":"voicekey_x"}]}"#,
    ))]);
    let list = voices(&fake).list_prebuilt().await.unwrap();
    let ids: Vec<&str> = list.iter().map(|v| v.id.as_str()).collect();
    assert_eq!(ids, ["Kore"]);
}

#[tokio::test]
async fn paging_stops_at_the_ten_page_cap() {
    let pages = (0..12)
        .map(|n| Ok(single(&format!("Voice{n}"), Some("more"))))
        .collect();
    let fake = Fake::with_pages(pages);
    let list = voices(&fake).list_prebuilt().await.unwrap();
    assert_eq!(list.len(), 10);
    assert_eq!(fake.tokens.lock().unwrap().len(), 10);
}

#[tokio::test]
async fn an_empty_next_token_ends_paging() {
    let fake = Fake::with_pages(vec![Ok(single("Kore", Some("")))]);
    assert_eq!(voices(&fake).list_prebuilt().await.unwrap().len(), 1);
    assert_eq!(fake.tokens.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_stored_voice_that_exists_is_found_and_the_exact_id_is_requested() {
    let raw: RawVoice = serde_json::from_str(include_str!("fixtures/voices_get_200.json")).unwrap();
    let fake = Fake::with_gets(vec![Ok(raw)]);
    let lookup = voices(&fake).get_voice("voice_testfixture1").await.unwrap();
    assert_eq!(
        lookup,
        VoiceLookup::Found(VoiceInfo {
            id: "voice_testfixture1".to_owned(),
            display_name: "Narrator".to_owned(),
            descriptor: Some("Warm and unhurried.".to_owned()),
        })
    );
    assert_eq!(*fake.ids.lock().unwrap(), ["voice_testfixture1"]);
}

#[tokio::test]
async fn a_404_is_unknown_not_an_error() {
    let fake = Fake::with_gets(vec![Err(http(
        404,
        include_str!("fixtures/voices_get_404.json"),
    ))]);
    let lookup = voices(&fake).get_voice("voice_testfixture1").await.unwrap();
    assert_eq!(lookup, VoiceLookup::Unknown);
}

#[tokio::test]
async fn a_malformed_id_is_refused_without_a_request() {
    let too_long = format!("voice_{}", "a".repeat(65));
    let ids = [
        "",
        "voice_",
        "Kore",
        "voice_has space",
        "voice_../x",
        "voice_a/b",
        "voice_é",
        " voice_testfixture1",
        too_long.as_str(),
    ];
    for id in ids {
        let fake = Fake::with_gets(Vec::new());
        let err = voices(&fake).get_voice(id).await.unwrap_err();
        assert_eq!(
            err,
            VoiceLookupError::BadId(VoiceIdError::Malformed),
            "{id:?}"
        );
        assert_eq!(fake.requests(), 0, "{id:?}");
    }
}

#[tokio::test]
async fn a_voicekey_is_refused_without_a_request() {
    let fake = Fake::with_gets(Vec::new());
    let err = voices(&fake)
        .get_voice("voicekey_abc123")
        .await
        .unwrap_err();
    assert_eq!(err, VoiceLookupError::BadId(VoiceIdError::Stateless));
    assert_eq!(err.to_string(), VoiceIdError::Stateless.message());
    assert_eq!(fake.requests(), 0);
}

#[tokio::test]
async fn list_failures_map_to_the_typed_errors() {
    let cases = [
        (http(401, ""), GeminiError::InvalidKey),
        (TransportFailure::Network, GeminiError::Offline),
        (TransportFailure::Malformed, GeminiError::MalformedResponse),
        (http(503, "down"), GeminiError::Other { status: 503 }),
    ];
    for (failure, expected) in cases {
        let fake = Fake::with_pages(vec![Err(failure)]);
        assert_eq!(voices(&fake).list_prebuilt().await.unwrap_err(), expected);
    }
}

#[tokio::test]
async fn a_failure_on_a_later_page_is_an_error_not_a_short_list() {
    let fake = Fake::with_pages(vec![
        Ok(single("Kore", Some("more"))),
        Err(TransportFailure::Network),
    ]);
    assert_eq!(
        voices(&fake).list_prebuilt().await.unwrap_err(),
        GeminiError::Offline
    );
}

#[tokio::test]
async fn get_failures_other_than_404_map_to_the_typed_errors() {
    let cases = [
        (http(401, ""), GeminiError::InvalidKey, Some(401)),
        (http(403, ""), GeminiError::InvalidKey, Some(403)),
        (TransportFailure::Network, GeminiError::Offline, None),
        (http(500, ""), GeminiError::Other { status: 500 }, Some(500)),
    ];
    for (failure, error, status) in cases {
        let fake = Fake::with_gets(vec![Err(failure)]);
        let err = voices(&fake)
            .get_voice("voice_testfixture1")
            .await
            .unwrap_err();
        let detail = FailureDetail {
            status,
            reason: None,
        };
        assert_eq!(err, VoiceLookupError::Failed { error, detail });
    }
}

#[tokio::test]
async fn a_failed_lookup_names_the_status_and_googles_reason_without_the_key() {
    let body = format!(r#"{{"error":{{"message":"Voice not allowed for key {KEY}"}}}}"#);
    let fake = Fake::with_gets(vec![Err(http(500, &body))]);
    let err = voices(&fake)
        .get_voice("voice_testfixture1")
        .await
        .unwrap_err();
    let VoiceLookupError::Failed { detail, .. } = &err else {
        panic!("expected a failed lookup, got {err:?}");
    };
    assert_eq!(detail.status, Some(500));
    assert!(detail
        .reason
        .as_deref()
        .unwrap()
        .contains("Voice not allowed"));
    let message = err.to_string();
    assert!(message.contains("(status 500)."), "{message}");
    assert!(
        message.contains("Google said: Voice not allowed"),
        "{message}"
    );
    assert!(!format!("{message} {err:?}").contains(KEY));
}

#[tokio::test]
async fn a_rate_limit_carries_a_reason_with_the_key_scrubbed() {
    let body = format!(r#"{{"error":{{"message":"quota exceeded for key {KEY}"}}}}"#);
    let fake = Fake::with_pages(vec![Err(http(429, &body))]);
    let err = voices(&fake).list_prebuilt().await.unwrap_err();
    let GeminiError::RateLimited { reason } = &err else {
        panic!("expected a rate limit, got {err:?}");
    };
    assert!(reason.contains("quota exceeded"));
    assert!(!format!("{err} {err:?}").contains(KEY));
}

#[tokio::test]
async fn no_error_ever_shows_the_key() {
    let leaky = format!("{KEY} https://example.test/?key={KEY}");
    for status in [400, 401, 403, 429, 500] {
        let fake = Fake::with_pages(vec![Err(http(status, &leaky))]);
        let err = voices(&fake).list_prebuilt().await.unwrap_err();
        assert!(!format!("{err} {err:?}").contains(KEY), "{status}");
        let fake = Fake::with_gets(vec![Err(http(status, &leaky))]);
        let err = voices(&fake)
            .get_voice("voice_testfixture1")
            .await
            .unwrap_err();
        assert!(!format!("{err} {err:?}").contains(KEY), "{status}");
    }
}
