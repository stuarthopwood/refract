// Turns a failed `models.list` call into a typed, safe-to-show `GeminiError`.
use super::models::is_valid_model_id;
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

/// The HTTP status and Google's reason a failed call reports, both already safe to show.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FailureDetail {
    pub status: Option<u16>,
    pub reason: Option<String>,
}

impl FailureDetail {
    /// The detail a transport failure carries; `key` only scrubs the reason.
    pub fn from_failure(failure: &TransportFailure, key: &str) -> Self {
        match failure {
            TransportFailure::Http { status, body } => Self {
                status: Some(*status),
                reason: reason_text(body, key),
            },
            TransportFailure::Network | TransportFailure::Malformed => Self::default(),
        }
    }
}

/// A Gemini call that failed, with the model, the audio seconds known at failure, the raw
/// `usageMetadata` if Google answered, and the status and reason Google gave.
#[derive(Debug, Clone, PartialEq)]
pub struct FailedCall {
    pub error: GeminiError,
    pub model: String,
    pub audio_seconds: f64,
    pub usage_metadata: Option<serde_json::Value>,
    pub detail: FailureDetail,
}

impl FailedCall {
    /// A call that failed after `model` was chosen but before any audio or answer was known.
    pub fn unsent(error: GeminiError, model: &str) -> Self {
        Self {
            error,
            model: model.to_owned(),
            audio_seconds: 0.0,
            usage_metadata: None,
            detail: FailureDetail::default(),
        }
    }

    /// The same failure with the status and reason of the transport failure that caused it.
    pub fn with_detail(self, detail: FailureDetail) -> Self {
        Self { detail, ..self }
    }

    /// The text to show: the error's own sentence, then the model, the status and Google's reason.
    pub fn message(&self) -> String {
        detailed_message(&self.error, &self.model, &self.detail)
    }
}

/// The error's sentence followed by "Model X, status N. Google said: reason." A client-side error
/// (no key, no keystore) never reached Google, so it names neither.
pub fn detailed_message(error: &GeminiError, model: &str, detail: &FailureDetail) -> String {
    let text = error.to_string();
    if matches!(
        error,
        GeminiError::MissingKey | GeminiError::KeyStore | GeminiError::SidecarOutdated
    ) {
        return text;
    }
    // A rate limit's own sentence already carries the reason, and `Other` already carries the
    // status.
    let reason = detail
        .reason
        .as_deref()
        .filter(|_| !matches!(error, GeminiError::RateLimited { .. }));
    let status = detail
        .status
        .filter(|_| !matches!(error, GeminiError::Other { .. }));
    let no_connection = matches!(error, GeminiError::Offline);
    match detail_sentence(model, status, no_connection, reason) {
        Some(sentence) => format!("{} {sentence}", text.trim_end()),
        None => text,
    }
}

/// "Model X, status N. Google said: reason." with each part left out when unknown; `None` when
/// nothing is known.
pub fn detail_sentence(
    model: &str,
    status: Option<u16>,
    no_connection: bool,
    reason: Option<&str>,
) -> Option<String> {
    let mut parts = Vec::new();
    if is_valid_model_id(model) {
        parts.push(format!("Model {model}"));
    }
    let first = parts.is_empty();
    match (status, no_connection) {
        (Some(status), _) if first => parts.push(format!("Status {status}")),
        (Some(status), _) => parts.push(format!("status {status}")),
        (None, true) if first => parts.push("No connection".to_owned()),
        (None, true) => parts.push("no connection".to_owned()),
        (None, false) => {}
    }
    let mut sentence = parts.join(", ");
    if !sentence.is_empty() {
        sentence.push('.');
    }
    if let Some(reason) = reason {
        if !sentence.is_empty() {
            sentence.push(' ');
        }
        sentence.push_str(&format!(
            "Google said: {}.",
            reason.trim_end_matches(['.', '!', '?'])
        ));
    }
    (!sentence.is_empty()).then_some(sentence)
}

/// The optional `model`, `status` and `reason` fields an error carries to the renderer; each is
/// left out when unknown, and a model that is not a valid model ID is never sent.
pub fn detail_fields(
    model: &str,
    detail: &FailureDetail,
) -> serde_json::Map<String, serde_json::Value> {
    let mut fields = serde_json::Map::new();
    if is_valid_model_id(model) {
        fields.insert("model".to_owned(), model.into());
    }
    fields.extend(status_reason_fields(detail));
    fields
}

/// Like `detail_fields` for a call that has no model: only the `status` and `reason` fields.
pub fn status_reason_fields(
    detail: &FailureDetail,
) -> serde_json::Map<String, serde_json::Value> {
    let mut fields = serde_json::Map::new();
    if let Some(status) = detail.status {
        fields.insert("status".to_owned(), status.into());
    }
    if let Some(reason) = &detail.reason {
        fields.insert("reason".to_owned(), reason.as_str().into());
    }
    fields
}

/// Logs a failed Gemini call; the model is named only when it is a valid model ID.
pub fn log_failed_call(what: &str, error: &GeminiError, model: &str, detail: &FailureDetail) {
    let model = if is_valid_model_id(model) {
        model
    } else {
        "none"
    };
    log::warn!(
        "{what} failed: code={} model={model} status={:?} reason={}",
        error.code(),
        detail.status,
        detail.reason.as_deref().unwrap_or("none")
    );
}

/// Google's reason for a failure, safe to show: the key and URLs removed, control characters
/// stripped, cut to 200 characters; `None` when nothing safe is left.
pub fn reason_text(body: &str, key: &str) -> Option<String> {
    let message = match serde_json::from_str::<serde_json::Value>(body) {
        Ok(json) => json
            .pointer("/error/message")
            .and_then(|m| m.as_str())
            .map(str::to_owned)?,
        Err(_) => body.to_owned(),
    };
    let cleaned: String = message
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let cleaned = if key.is_empty() {
        cleaned
    } else {
        cleaned.replace(key, "<redacted>")
    };
    let without_urls = cleaned
        .split_whitespace()
        .filter(|word| !word.contains("://"))
        .collect::<Vec<_>>()
        .join(" ");
    let reason: String = without_urls.chars().take(MAX_REASON_CHARS).collect();
    let unsafe_text = reason.contains("://") || (!key.is_empty() && reason.contains(key));
    (!reason.is_empty() && !unsafe_text).then_some(reason)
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
                reason: reason_text(body, key).unwrap_or_default(),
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
