// The production `reqwest` transport for Gemini transcription. The key travels only in a
// sensitive header, redirects are never followed and both bodies are capped, as in `speech.rs`.
use std::time::Duration;

use reqwest::{Client, Request, Url};
use serde_json::Value;

use super::client::{key_header, read_capped, MAX_ERROR_BYTES};
use super::errors::TransportFailure;
use super::transcribe::TranscribeTransport;
use super::{ApiKey, GeminiError};

const MODELS_BASE_URL: &str = "https://generativelanguage.googleapis.com/v1beta/models";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// A five-minute clip uploads and transcribes well inside this; it only stops a stalled request.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

/// Sends transcription requests to Google.
pub struct ReqwestTranscribeTransport {
    http: Client,
}

impl ReqwestTranscribeTransport {
    /// Builds the HTTP client; a failure here is a setup error, not a network one.
    pub fn new() -> Result<Self, GeminiError> {
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|_| GeminiError::ClientSetup)?;
        Ok(Self { http })
    }
}

/// The `generateContent` request for `model`; `model` must already be a valid model id.
pub(super) fn generate_request(
    http: &Client,
    key: &ApiKey,
    model: &str,
    body: &Value,
) -> Result<Request, TransportFailure> {
    let url = Url::parse(&format!("{MODELS_BASE_URL}/{model}:generateContent"))
        .map_err(|_| TransportFailure::Network)?;
    http.post(url)
        .header("x-goog-api-key", key_header(key)?)
        .json(body)
        .build()
        .map_err(|_| TransportFailure::Network)
}

impl TranscribeTransport for ReqwestTranscribeTransport {
    async fn generate(
        &self,
        key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<Value, TransportFailure> {
        let request = generate_request(&self.http, key, model, body)?;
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
        let bytes = read_capped(&mut response, MAX_RESPONSE_BYTES).await?;
        serde_json::from_slice(&bytes).map_err(|_| TransportFailure::Malformed)
    }
}

#[cfg(test)]
#[path = "transcribe_http.test.rs"]
mod tests;
