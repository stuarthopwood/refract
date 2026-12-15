use std::sync::Mutex;

use super::*;

/// Serves queued results in order and records the page token each call asked for.
struct Fake {
    pages: Mutex<Vec<Result<RawPage, TransportFailure>>>,
    tokens: Mutex<Vec<Option<String>>>,
}

impl Fake {
    fn new(pages: Vec<Result<RawPage, TransportFailure>>) -> Self {
        Self {
            pages: Mutex::new(pages),
            tokens: Mutex::new(Vec::new()),
        }
    }
}

impl ModelsTransport for &Fake {
    async fn list_page(
        &self,
        _key: &ApiKey,
        page_token: Option<&str>,
    ) -> Result<RawPage, TransportFailure> {
        self.tokens
            .lock()
            .unwrap()
            .push(page_token.map(str::to_owned));
        self.pages.lock().unwrap().remove(0)
    }
}

fn page(id: &str, next: Option<&str>) -> RawPage {
    RawPage {
        models: vec![RawModel {
            name: format!("models/{id}"),
            display_name: None,
            supported_generation_methods: vec!["bidiGenerateContent".to_owned()],
        }],
        next_page_token: next.map(str::to_owned),
    }
}

fn client(fake: &Fake) -> GeminiClient<&Fake> {
    GeminiClient::new(ApiKey::new("sk-secret").unwrap(), fake)
}

#[tokio::test]
async fn two_pages_are_joined_and_the_second_call_carries_the_token() {
    let fake = Fake::new(vec![
        Ok(page("a-live", Some("t2"))),
        Ok(page("b-live", None)),
    ]);
    let list = client(&fake).list_models(VoiceMode::Live).await.unwrap();
    assert_eq!(list.models.len(), 2);
    assert_eq!(*fake.tokens.lock().unwrap(), [None, Some("t2".to_owned())]);
}

#[tokio::test]
async fn paging_stops_at_the_ten_page_cap() {
    let pages = (0..12)
        .map(|n| Ok(page(&format!("m{n}-live"), Some("more"))))
        .collect();
    let fake = Fake::new(pages);
    let list = client(&fake).list_models(VoiceMode::Live).await.unwrap();
    assert_eq!(list.models.len(), 10);
    assert_eq!(fake.tokens.lock().unwrap().len(), 10);
}

#[tokio::test]
async fn a_failing_transport_maps_to_the_typed_error() {
    let fake = Fake::new(vec![Err(TransportFailure::Http {
        status: 403,
        body: String::new(),
    })]);
    let err = client(&fake)
        .list_models(VoiceMode::Live)
        .await
        .unwrap_err();
    assert_eq!(err, GeminiError::InvalidKey);
    let fake = Fake::new(vec![Err(TransportFailure::Network)]);
    let err = client(&fake)
        .list_models(VoiceMode::Live)
        .await
        .unwrap_err();
    assert_eq!(err, GeminiError::Offline);
}

#[test]
fn the_key_is_in_the_header_and_never_in_the_url() {
    let http = Client::new();
    let key = ApiKey::new("sk-secret").unwrap();
    let request = build_request(&http, &key, Some("tok")).unwrap();
    let url = request.url().as_str();
    assert!(!url.contains("sk-secret"));
    assert!(!url.contains("key="));
    assert!(url.starts_with("https://generativelanguage.googleapis.com/v1beta/models?"));
    assert!(url.contains("pageToken=tok"));
    let header = request.headers().get("x-goog-api-key").unwrap();
    assert_eq!(header.to_str().unwrap(), "sk-secret");
    assert!(header.is_sensitive());
}

/// Serves queued chunks; `Err` stands for the connection dropping mid-body.
struct Chunks(Vec<Result<&'static str, ()>>);

impl BodyChunks for Chunks {
    async fn append_next(&mut self, sink: &mut Vec<u8>) -> Result<bool, TransportFailure> {
        if self.0.is_empty() {
            return Ok(false);
        }
        match self.0.remove(0) {
            Ok(chunk) => {
                sink.extend_from_slice(chunk.as_bytes());
                Ok(true)
            }
            Err(()) => Err(TransportFailure::Network),
        }
    }
}

#[tokio::test]
async fn a_connection_cut_mid_body_is_offline_not_a_short_body() {
    let mut cut = Chunks(vec![Ok(r#"{"models":[{"na"#), Err(())]);
    let failure = read_capped(&mut cut, 1024).await.unwrap_err();
    assert_eq!(failure, TransportFailure::Network);
    assert_eq!(map_failure(&failure, "k"), GeminiError::Offline);
}

#[tokio::test]
async fn the_body_is_cut_at_the_cap_and_a_complete_body_is_kept_whole() {
    let mut long = Chunks(vec![Ok("0123456789"), Ok("abcdef")]);
    assert_eq!(read_capped(&mut long, 12).await.unwrap(), b"0123456789ab");
    let mut whole = Chunks(vec![Ok("{\"models\":"), Ok("[]}")]);
    assert_eq!(
        read_capped(&mut whole, 1024).await.unwrap(),
        b"{\"models\":[]}"
    );
}

#[test]
fn a_200_body_that_is_not_a_model_list_or_is_truncated_is_malformed() {
    for body in [
        "",
        "<html>oops</html>",
        r#"{"models":[{"name":"models/a"#,
        r#"{"models":7}"#,
    ] {
        let failure = parse_page(body.as_bytes()).unwrap_err();
        assert_eq!(failure, TransportFailure::Malformed, "{body}");
        assert_eq!(map_failure(&failure, "k"), GeminiError::MalformedResponse);
    }
}

#[test]
fn a_well_formed_page_parses_and_an_empty_object_is_an_empty_page() {
    let page = parse_page(
        br#"{"models":[{"name":"models/a","supportedGenerationMethods":[]}],"nextPageToken":"t"}"#,
    )
    .unwrap();
    assert_eq!(page.models.len(), 1);
    assert_eq!(page.next_page_token.as_deref(), Some("t"));
    assert!(parse_page(b"{}").unwrap().models.is_empty());
}
