// Gemini batch transcription: one `generateContent` call carrying a fixed instruction and the clip.
// The answer is plain data returned as text; it is never interpreted. The key stays in the transport.
use std::future::Future;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::{json, Value};

use super::errors::{map_failure, FailedCall, FailureDetail, TransportFailure};
use super::{ApiKey, GeminiError};

/// What the model is asked to do with the audio (FR-D6).
pub const INSTRUCTION: &str = "Transcribe the speech verbatim. Return only the text.";
/// Upload cap: a 300 s clip at 16 kHz mono is 9.6 MB, so this leaves room and stays inline-sized.
pub const MAX_UPLOAD_BYTES: usize = 10 * 1024 * 1024;
const WAV_HEADER_BYTES: usize = 44;

/// Sends one `generateContent` request and returns Google's decoded JSON answer. The future is
/// `Send` so a transcription can run inside the spawned dictation task.
pub trait TranscribeTransport {
    /// POSTs `body` for `model`; the key goes in a header, never the URL or body.
    fn generate(
        &self,
        key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> impl Future<Output = Result<Value, TransportFailure>> + Send;
}

/// One finished transcription; `usage_metadata` is the raw `usageMetadata` as received.
#[derive(Debug, Clone, PartialEq)]
pub struct Transcript {
    pub text: String,
    pub model: String,
    pub audio_seconds: f64,
    pub usage_metadata: Option<Value>,
}

/// Transcribes clips for a stored key through any transport.
pub struct GeminiTranscriber<T> {
    key: ApiKey,
    transport: T,
}

impl<T: TranscribeTransport> GeminiTranscriber<T> {
    /// A transcriber that signs every request with `key`.
    pub fn new(key: ApiKey, transport: T) -> Self {
        Self { key, transport }
    }

    /// Uploads `wav` (as built by `audio::encode_wav`) and returns the trimmed transcript.
    /// Oversize or unreadable audio is refused before anything is sent. A failure still carries
    /// the model and the clip's seconds, plus the response's usage when Google answered.
    pub async fn transcribe(&self, model: &str, wav: &[u8]) -> Result<Transcript, FailedCall> {
        if wav.len() > MAX_UPLOAD_BYTES {
            return Err(FailedCall::unsent(GeminiError::AudioTooLarge, model));
        }
        let audio_seconds = wav_seconds(wav).map_err(|error| FailedCall::unsent(error, model))?;
        let failed = |error, usage_metadata| FailedCall {
            error,
            model: model.to_owned(),
            audio_seconds,
            usage_metadata,
            detail: FailureDetail::default(),
        };
        let body = request_body(wav);
        let response = self
            .transport
            .generate(&self.key, model, &body)
            .await
            .map_err(|failure| {
                failed(map_failure(&failure, self.key.expose()), None)
                    .with_detail(FailureDetail::from_failure(&failure, self.key.expose()))
            })?;
        let usage_metadata = response.get("usageMetadata").cloned();
        match answer_text(&response) {
            Ok(text) => Ok(Transcript {
                text,
                model: model.to_owned(),
                audio_seconds,
                usage_metadata,
            }),
            Err(error) => Err(failed(error, usage_metadata)),
        }
    }
}

fn request_body(wav: &[u8]) -> Value {
    json!({
        "contents": [{
            "role": "user",
            "parts": [
                { "text": INSTRUCTION },
                { "inlineData": { "mimeType": "audio/wav", "data": BASE64.encode(wav) } },
            ],
        }],
    })
}

/// The clip length from the 44-byte mono 16-bit header `encode_wav` writes, so a clip over the
/// 60 s speech limit in `AudioClip` still times correctly and nothing is copied.
fn wav_seconds(wav: &[u8]) -> Result<f64, GeminiError> {
    let header_ok = wav.len() > WAV_HEADER_BYTES && &wav[0..4] == b"RIFF" && &wav[8..12] == b"WAVE";
    if !header_ok {
        return Err(GeminiError::UnreadableAudio);
    }
    let rate = u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]);
    if rate == 0 {
        return Err(GeminiError::UnreadableAudio);
    }
    Ok(((wav.len() - WAV_HEADER_BYTES) / 2) as f64 / f64::from(rate))
}

/// The joined, trimmed text parts of the first candidate. A clean stop with no parts is silence
/// (an empty transcript); a missing candidate or a blocked one is an unreadable answer.
fn answer_text(response: &Value) -> Result<String, GeminiError> {
    let candidate = response
        .pointer("/candidates/0")
        .ok_or(GeminiError::UnreadableAnswer)?;
    let Some(parts) = candidate
        .pointer("/content/parts")
        .and_then(Value::as_array)
    else {
        return match candidate.get("finishReason").and_then(Value::as_str) {
            Some("STOP") => Ok(String::new()),
            _ => Err(GeminiError::UnreadableAnswer),
        };
    };
    let joined: String = parts
        .iter()
        .filter_map(|part| part.get("text").and_then(Value::as_str))
        .collect();
    Ok(joined.trim().to_owned())
}

#[cfg(test)]
#[path = "transcribe.test.rs"]
mod tests;
