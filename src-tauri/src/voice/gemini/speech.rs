// Gemini text to speech: one `generateContent` call per sentence. The voice goes in the speech
// config, never in the prompt, and the key travels only in a sensitive header.
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::{Client, Url};
use serde::Deserialize;
use serde_json::{json, Value};

use super::audio::{decode_audio, AudioClip, MAX_DECODED_BYTES};
use super::client::{key_header, read_capped, GeminiClient, MAX_ERROR_BYTES};
use super::errors::{map_speech_failure, FailedCall, FailureDetail, TransportFailure};
use super::models::is_valid_model_id;
use super::voice_id::{is_prebuilt_name, CustomVoiceId};
use super::{ApiKey, GeminiError};

const MODELS_BASE_URL: &str = "https://generativelanguage.googleapis.com/v1beta/models";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// One sentence normally answers in a few seconds; this only stops a stalled request.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
/// Largest base64 text that can still decode to `MAX_DECODED_BYTES` (padding included).
const MAX_BASE64_CHARS: usize = MAX_DECODED_BYTES / 3 * 4 + 4;
/// The audio answer plus its JSON envelope and usage block.
const MAX_RESPONSE_BYTES: usize = MAX_BASE64_CHARS + 64 * 1024;

/// A decoded `generateContent` speech answer; only the fields Refract reads.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechResponse {
    #[serde(default)]
    candidates: Vec<Candidate>,
    #[serde(default)]
    usage_metadata: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct Candidate {
    content: Option<Content>,
}

#[derive(Debug, Deserialize)]
struct Content {
    #[serde(default)]
    parts: Vec<Part>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Part {
    inline_data: Option<InlineData>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InlineData {
    #[serde(default)]
    mime_type: String,
    #[serde(default)]
    data: String,
}

/// Sends one synthesis request; tests substitute a canned answer.
#[allow(async_fn_in_trait)]
pub trait SpeechTransport {
    /// POSTs `body` to `model`'s `generateContent`; `model` is already a validated id.
    async fn generate(
        &self,
        key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<SpeechResponse, TransportFailure>;
}

/// One synthesised sentence as the host plays it.
#[derive(Debug, Clone, PartialEq)]
pub struct SpeechAudio {
    pub model: String,
    pub clip: AudioClip,
    /// Length of the synthesised clip, for usage accounting.
    pub audio_seconds: f64,
    /// The response's `usageMetadata` exactly as received; absent when Google sent none.
    pub usage_metadata: Option<Value>,
}

/// Whether `voice` names a custom voice; a malformed or `voicekey_` stateless ID is refused.
fn is_custom_voice(voice: &str) -> Result<bool, GeminiError> {
    if voice.starts_with("voice_") || voice.starts_with("voicekey_") {
        return CustomVoiceId::parse(voice)
            .map(|_| true)
            .map_err(|_| GeminiError::ClientSetup);
    }
    if is_prebuilt_name(voice) {
        return Ok(false);
    }
    Err(GeminiError::ClientSetup)
}

fn request_body(voice: &str, text: &str) -> Value {
    json!({
        "contents": [{ "role": "user", "parts": [{ "text": text }] }],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": { "voiceConfig": { "voice": voice } },
        },
    })
}

fn decode_response(response: &SpeechResponse) -> Result<AudioClip, GeminiError> {
    let inline = response
        .candidates
        .first()
        .and_then(|candidate| candidate.content.as_ref())
        .and_then(|content| {
            content
                .parts
                .iter()
                .find_map(|part| part.inline_data.as_ref())
        })
        .ok_or(GeminiError::UnreadableAudio)?;
    if inline.data.len() > MAX_BASE64_CHARS {
        return Err(GeminiError::AudioTooLarge);
    }
    let bytes = BASE64
        .decode(&inline.data)
        .map_err(|_| GeminiError::UnreadableAudio)?;
    decode_audio(&inline.mime_type, &bytes)
}

impl<T: SpeechTransport> GeminiClient<T> {
    /// Synthesises `text` with `model` and `voice` (a prebuilt name or a `voice_` ID). A failure
    /// still carries the model, 0 seconds, and the response's usage when Google answered.
    pub async fn synthesize(
        &self,
        model: &str,
        voice: &str,
        text: &str,
    ) -> Result<SpeechAudio, FailedCall> {
        if !is_valid_model_id(model) {
            return Err(FailedCall::unsent(GeminiError::ClientSetup, model));
        }
        let custom = is_custom_voice(voice).map_err(|error| FailedCall::unsent(error, model))?;
        let response = self
            .transport
            .generate(&self.key, model, &request_body(voice, text))
            .await
            .map_err(|failure| {
                FailedCall::unsent(
                    map_speech_failure(&failure, self.key.expose(), custom),
                    model,
                )
                .with_detail(FailureDetail::from_failure(&failure, self.key.expose()))
            })?;
        match decode_response(&response) {
            Ok(clip) => Ok(SpeechAudio {
                model: model.to_owned(),
                audio_seconds: clip.seconds(),
                clip,
                usage_metadata: response.usage_metadata,
            }),
            Err(error) => Err(FailedCall {
                usage_metadata: response.usage_metadata,
                ..FailedCall::unsent(error, model)
            }),
        }
    }
}

/// The production transport over `reqwest`; redirects are never followed.
pub struct ReqwestSpeechTransport {
    http: Client,
}

impl ReqwestSpeechTransport {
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

impl SpeechTransport for ReqwestSpeechTransport {
    async fn generate(
        &self,
        key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<SpeechResponse, TransportFailure> {
        let url = Url::parse(&format!("{MODELS_BASE_URL}/{model}:generateContent"))
            .map_err(|_| TransportFailure::Network)?;
        let request = self
            .http
            .post(url)
            .header("x-goog-api-key", key_header(key)?)
            .json(body)
            .build()
            .map_err(|_| TransportFailure::Network)?;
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
#[path = "speech.test.rs"]
mod tests;
