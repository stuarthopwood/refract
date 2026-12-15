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
    let fake = Fake::new(vec![Ok(page("a-live", Some("t2"))), Ok(page("b-live", None))]);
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
    let err = client(&fake).list_models(VoiceMode::Live).await.unwrap_err();
    assert_eq!(err, GeminiError::InvalidKey);
    let fake = Fake::new(vec![Err(TransportFailure::Network)]);
    let err = client(&fake).list_models(VoiceMode::Live).await.unwrap_err();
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
