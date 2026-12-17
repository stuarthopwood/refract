// Turns a failed `models.list` call into a typed, safe-to-show `GeminiError`.
use super::GeminiError;

const MAX_REASON_CHARS: usize = 200;

/// What a transport reports when a request did not produce a page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportFailure {
    /// Google answered with a non-success status.
    Http { status: u16, body: String },
    /// Connect, DNS, timeout or a connection cut mid-body.
    Network,
    /// A success status whose body was truncated or is not a model list.
    Malformed,
}

/// A Gemini call that failed, with what it spent: the model, the audio seconds known at failure
/// (0 when none) and the raw `usageMetadata` when Google answered before the failure.
#[derive(Debug, Clone, PartialEq)]
pub struct FailedCall {
    pub error: GeminiError,
    pub model: String,
    pub audio_seconds: f64,
    pub usage_metadata: Option<serde_json::Value>,
}

impl FailedCall {
    /// A call that failed after `model` was chosen but before any audio or answer was known.
    pub fn unsent(error: GeminiError, model: &str) -> Self {
        Self {
            error,
            model: model.to_owned(),
            audio_seconds: 0.0,
            usage_metadata: None,
        }
    }
}

/// The reason text for a rate limit: the body's `error.message` (or the raw body), cleaned of the
/// key and of anything URL-shaped, cut to 200 characters.
fn reason_text(body: &str, key: &str) -> String {
    let message = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|json| {
            json.pointer("/error/message")
                .and_then(|m| m.as_str())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| body.to_owned());
    let cleaned = if key.is_empty() {
        message
    } else {
        message.replace(key, "<redacted>")
    };
    let without_urls = cleaned
        .split_whitespace()
        .filter(|word| !word.contains("://"))
        .collect::<Vec<_>>()
        .join(" ");
    without_urls.chars().take(MAX_REASON_CHARS).collect()
}

/// Maps a failure to its error; `key` is only used to scrub the reason text.
pub fn map_failure(failure: &TransportFailure, key: &str) -> GeminiError {
    match failure {
        TransportFailure::Network => GeminiError::Offline,
        TransportFailure::Malformed => GeminiError::MalformedResponse,
        TransportFailure::Http { status, body } => match *status {
            401 | 403 => GeminiError::InvalidKey,
            400 if body.contains("API_KEY_INVALID") => GeminiError::InvalidKey,
            429 => GeminiError::RateLimited {
                reason: reason_text(body, key),
            },
            other => GeminiError::Other { status: other },
        },
    }
}

/// Like `map_failure`, but a refusal naming the voice on a request for a custom voice is the tier
/// error, so the cause is not hidden behind a generic one.
pub fn map_speech_failure(
    failure: &TransportFailure,
    key: &str,
    custom_voice: bool,
) -> GeminiError {
    if let TransportFailure::Http { status, body } = failure {
        if custom_voice
            && matches!(*status, 400 | 403 | 404)
            && !body.contains("API_KEY_INVALID")
            && body.to_ascii_lowercase().contains("voice")
        {
            return GeminiError::CustomVoiceUnavailable;
        }
    }
    map_failure(failure, key)
}

#[cfg(test)]
#[path = "errors.test.rs"]
mod tests;
