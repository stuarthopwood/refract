// The Gemini `models.list` client. The key goes in the `x-goog-api-key` header only, so no URL,
// error string or trace ever holds it. Built only after provider resolution picked Gemini.
use std::time::Duration;

use reqwest::header::HeaderValue;
use reqwest::{Client, Request, Url};
use serde::Deserialize;

use super::errors::{map_failure, TransportFailure};
use super::models::{models_for_mode, GeminiModelList, RawModel};
use super::{ApiKey, GeminiError, VoiceMode};

const MODELS_URL: &str = "https://generativelanguage.googleapis.com/v1beta/models";
const PAGE_SIZE: &str = "1000";
/// A well-behaved account lists far fewer; the cap stops a loop on a misbehaving server.
const MAX_PAGES: usize = 10;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_PAGE_BYTES: usize = 4 * 1024 * 1024;
pub(super) const MAX_ERROR_BYTES: usize = 4096;

/// One decoded `models.list` page.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPage {
    #[serde(default)]
    pub models: Vec<RawModel>,
    #[serde(default)]
    pub next_page_token: Option<String>,
}

/// Fetches one page; tests substitute a canned one.
#[allow(async_fn_in_trait)]
pub trait ModelsTransport {
    async fn list_page(
        &self,
        key: &ApiKey,
        page_token: Option<&str>,
    ) -> Result<RawPage, TransportFailure>;
}

/// Lists models for a stored key through any transport.
pub struct GeminiClient<T> {
    pub(super) key: ApiKey,
    pub(super) transport: T,
}

impl<T> GeminiClient<T> {
    /// A client for `key` over `transport`; each operation needs its own transport trait.
    pub fn new(key: ApiKey, transport: T) -> Self {
        Self { key, transport }
    }
}

impl<T: ModelsTransport> GeminiClient<T> {
    /// Every page (up to the cap), filtered for `mode`.
    pub async fn list_models(&self, mode: VoiceMode) -> Result<GeminiModelList, GeminiError> {
        let mut all: Vec<RawModel> = Vec::new();
        let mut token: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let page = self
                .transport
                .list_page(&self.key, token.as_deref())
                .await
                .map_err(|failure| map_failure(&failure, self.key.expose()))?;
            all.extend(page.models);
            match page.next_page_token.filter(|next| !next.is_empty()) {
                Some(next) => token = Some(next),
                None => break,
            }
        }
        Ok(models_for_mode(mode, &all))
    }
}

/// The production transport over `reqwest`; redirects are never followed.
pub struct ReqwestTransport {
    http: Client,
}

impl ReqwestTransport {
    pub fn new() -> Result<Self, GeminiError> {
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|_| GeminiError::ClientSetup)?;
        Ok(Self { http })
    }
}

/// The key as a sensitive header value, so it never shows in a debug print of the request.
pub(super) fn key_header(key: &ApiKey) -> Result<HeaderValue, TransportFailure> {
    let mut header = HeaderValue::from_str(key.expose()).map_err(|_| TransportFailure::Http {
        status: 401,
        body: String::new(),
    })?;
    header.set_sensitive(true);
    Ok(header)
}

/// The request for one page: the key only in a sensitive header, never in the URL.
pub fn build_request(
    http: &Client,
    key: &ApiKey,
    page_token: Option<&str>,
) -> Result<Request, TransportFailure> {
    let mut url = Url::parse(MODELS_URL).map_err(|_| TransportFailure::Network)?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("pageSize", PAGE_SIZE);
        if let Some(token) = page_token {
            query.append_pair("pageToken", token);
        }
    }
    http.get(url)
        .header("x-goog-api-key", key_header(key)?)
        .build()
        .map_err(|_| TransportFailure::Network)
}

/// A response body delivered in chunks; a trait so tests can cut the stream part-way.
pub(super) trait BodyChunks {
    /// Appends the next chunk to `sink`; `Ok(false)` once the body has ended.
    async fn append_next(&mut self, sink: &mut Vec<u8>) -> Result<bool, TransportFailure>;
}

impl BodyChunks for reqwest::Response {
    async fn append_next(&mut self, sink: &mut Vec<u8>) -> Result<bool, TransportFailure> {
        match self.chunk().await {
            Ok(Some(chunk)) => {
                sink.extend_from_slice(&chunk);
                Ok(true)
            }
            Ok(None) => Ok(false),
            Err(_) => Err(TransportFailure::Network),
        }
    }
}

/// Reads at most `max` bytes; a connection cut mid-body is a network failure, not a short body.
pub(super) async fn read_capped(
    body: &mut impl BodyChunks,
    max: usize,
) -> Result<Vec<u8>, TransportFailure> {
    let mut bytes = Vec::new();
    while body.append_next(&mut bytes).await? {
        if bytes.len() >= max {
            bytes.truncate(max);
            break;
        }
    }
    Ok(bytes)
}

/// A body that is not a model list (including one cut off at the size cap) is `Malformed`.
fn parse_page(body: &[u8]) -> Result<RawPage, TransportFailure> {
    serde_json::from_slice(body).map_err(|_| TransportFailure::Malformed)
}

impl ModelsTransport for ReqwestTransport {
    async fn list_page(
        &self,
        key: &ApiKey,
        page_token: Option<&str>,
    ) -> Result<RawPage, TransportFailure> {
        let request = build_request(&self.http, key, page_token)?;
        let mut response = self
            .http
            .execute(request)
            .await
            .map_err(|_| TransportFailure::Network)?;
        let status = response.status().as_u16();
        if !response.status().is_success() {
            // The status alone decides the error, so a cut error body still reports it.
            let body = read_capped(&mut response, MAX_ERROR_BYTES)
                .await
                .unwrap_or_default();
            return Err(TransportFailure::Http {
                status,
                body: String::from_utf8_lossy(&body).into_owned(),
            });
        }
        parse_page(&read_capped(&mut response, MAX_PAGE_BYTES).await?)
    }
}

#[cfg(test)]
#[path = "client.test.rs"]
mod tests;
