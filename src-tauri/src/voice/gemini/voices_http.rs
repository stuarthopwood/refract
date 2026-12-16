// The production `reqwest` transport for the Gemini voices API. The key travels only in a
// sensitive header, redirects are never followed and error bodies are capped, as in `client.rs`.
use std::time::Duration;

use reqwest::{Client, Request, Url};
use serde::de::DeserializeOwned;

use super::client::{key_header, read_capped, MAX_ERROR_BYTES};
use super::errors::TransportFailure;
use super::voices::{RawVoice, RawVoicePage, VoicesTransport};
use super::{ApiKey, GeminiError};

const VOICES_URL: &str = "https://generativelanguage.googleapis.com/v1beta/voices";
const PAGE_SIZE: &str = "100";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_BODY_BYTES: usize = 1024 * 1024;

/// Fetches voice pages and single voices from Google.
pub struct ReqwestVoicesTransport {
    http: Client,
}

impl ReqwestVoicesTransport {
    /// A client that never follows a redirect.
    pub fn new() -> Result<Self, GeminiError> {
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|_| GeminiError::ClientSetup)?;
        Ok(Self { http })
    }

    async fn send<T: DeserializeOwned>(&self, request: Request) -> Result<T, TransportFailure> {
        let mut response = self
            .http
            .execute(request)
            .await
            .map_err(|_| TransportFailure::Network)?;
        if !response.status().is_success() {
            let status = response.status().as_u16();
            // The status alone decides the error, so a cut error body still reports it.
            let body = read_capped(&mut response, MAX_ERROR_BYTES)
                .await
                .unwrap_or_default();
            return Err(TransportFailure::Http {
                status,
                body: String::from_utf8_lossy(&body).into_owned(),
            });
        }
        let body = read_capped(&mut response, MAX_BODY_BYTES).await?;
        serde_json::from_slice(&body).map_err(|_| TransportFailure::Malformed)
    }
}

/// The prebuilt-catalog request: the key only in a sensitive header, never in the URL.
pub(super) fn list_request(
    http: &Client,
    key: &ApiKey,
    page_token: Option<&str>,
) -> Result<Request, TransportFailure> {
    let mut url = Url::parse(VOICES_URL).map_err(|_| TransportFailure::Network)?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("filter", "type=prebuilt");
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

/// The single-voice request; `id` has already passed `CustomVoiceId::parse`, so it is path-safe.
pub(super) fn get_request(
    http: &Client,
    key: &ApiKey,
    id: &str,
) -> Result<Request, TransportFailure> {
    let url = Url::parse(&format!("{VOICES_URL}/{id}")).map_err(|_| TransportFailure::Network)?;
    http.get(url)
        .header("x-goog-api-key", key_header(key)?)
        .build()
        .map_err(|_| TransportFailure::Network)
}

impl VoicesTransport for ReqwestVoicesTransport {
    async fn list_prebuilt_page(
        &self,
        key: &ApiKey,
        page_token: Option<&str>,
    ) -> Result<RawVoicePage, TransportFailure> {
        self.send(list_request(&self.http, key, page_token)?).await
    }

    async fn get_voice(&self, key: &ApiKey, id: &str) -> Result<RawVoice, TransportFailure> {
        self.send(get_request(&self.http, key, id)?).await
    }
}

#[cfg(test)]
#[path = "voices_http.test.rs"]
mod tests;
