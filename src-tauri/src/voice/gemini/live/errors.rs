// Maps how a Live socket ended (upgrade status, close code and reason) to what the session does
// next and what the renderer shows. No message ever carries the key, a URL or a raw body.
use super::super::errors::{map_failure, reason_text, FailureDetail, TransportFailure};
use super::super::models::is_valid_model_id;
use super::super::GeminiError;

/// Why a Live conversation ended, as the `ended` event reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LiveEnd {
    User,
    IdleTimeout,
    Limit,
    Error,
}

impl LiveEnd {
    /// The wire value of the `reason` field.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::IdleTimeout => "idle-timeout",
            Self::Limit => "limit",
            Self::Error => "error",
        }
    }
}

/// A failure shown inline by the renderer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveFailure {
    Gemini(GeminiError),
    /// Close 1007 right after setup: Gemini did not accept the chosen voice.
    VoiceRejected {
        voice: String,
    },
    /// The local Live engine is not on main yet.
    LocalUnavailable,
    /// The Personal Agent session stopped or was removed while a request was running.
    AgentGone,
    /// A failure plus the status and reason Google gave; never built for an empty detail, so a
    /// bare failure still compares equal to the same failure.
    Detailed(Box<LiveFailure>, FailureDetail),
}

/// What the renderer shows under a failure's sentence; every part is left out when unknown.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ShownDetail {
    pub model: Option<String>,
    pub status: Option<u16>,
    pub reason: Option<String>,
}

impl LiveFailure {
    /// The code the renderer maps to its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Gemini(error) => error.code(),
            Self::VoiceRejected { .. } => "gemini_voice_rejected",
            Self::LocalUnavailable => "live_local_unavailable",
            Self::AgentGone => "live_agent_gone",
            Self::Detailed(inner, _) => inner.code(),
        }
    }

    /// Safe-to-show text.
    pub fn message(&self) -> String {
        match self {
            Self::Gemini(error) => error.to_string(),
            Self::VoiceRejected { voice } => format!(
                "Gemini did not accept the voice \"{voice}\". Pick another voice in Voice settings."
            ),
            Self::LocalUnavailable => "Local Live isn't available yet.".to_owned(),
            Self::AgentGone => {
                "The Personal Agent stopped, so the voice conversation ended.".to_owned()
            }
            Self::Detailed(inner, _) => inner.message(),
        }
    }

    /// The failure for a Gemini-selected start with no key.
    pub fn missing_key() -> Self {
        Self::Gemini(GeminiError::MissingKey)
    }

    /// The same failure carrying what Google said.
    pub fn with_detail(self, detail: FailureDetail) -> Self {
        if detail == FailureDetail::default() {
            return self;
        }
        match self {
            Self::Detailed(inner, _) => Self::Detailed(inner, detail),
            other => Self::Detailed(Box::new(other), detail),
        }
    }

    fn google_detail(&self) -> Option<&FailureDetail> {
        match self {
            Self::Detailed(_, detail) => Some(detail),
            _ => None,
        }
    }

    fn reached_google(&self) -> bool {
        match self {
            Self::Gemini(error) => !matches!(
                error,
                GeminiError::MissingKey
                    | GeminiError::KeyStore
                    | GeminiError::SidecarOutdated
                    | GeminiError::ClientSetup
            ),
            Self::VoiceRejected { .. } => true,
            Self::LocalUnavailable | Self::AgentGone => false,
            Self::Detailed(inner, _) => inner.reached_google(),
        }
    }

    fn sentence_has_reason(&self) -> bool {
        match self {
            Self::Gemini(GeminiError::RateLimited { .. }) => true,
            Self::Detailed(inner, _) => inner.sentence_has_reason(),
            _ => false,
        }
    }

    /// The model, status and reason to show beside the sentence. A failure that never reached
    /// Google names none of them, and a rate limit's own sentence already carries its reason.
    pub fn shown_detail(&self, model: &str) -> ShownDetail {
        if !self.reached_google() {
            return ShownDetail::default();
        }
        let detail = self.google_detail();
        ShownDetail {
            model: is_valid_model_id(model).then(|| model.to_owned()),
            status: detail.and_then(|d| d.status),
            reason: detail
                .and_then(|d| d.reason.clone())
                .filter(|_| !self.sentence_has_reason()),
        }
    }
}

/// What the session does when the socket closes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloseOutcome {
    /// Our own close, or Gemini's 1000/1005: not an error.
    Normal,
    /// The conversation is over with this reason and no error.
    End(LiveEnd),
    /// The attempt failed; show this inline and end with `error`.
    Fail(LiveFailure),
    /// A drop worth one resume cycle.
    Reconnect,
}

/// The upgrade was refused or never happened.
pub fn upgrade_failure(failure: &TransportFailure, key: &str) -> LiveFailure {
    LiveFailure::Gemini(map_failure(failure, key))
        .with_detail(FailureDetail::from_failure(failure, key))
}

/// A close frame's detail: the close code stands in for the status.
fn close_detail(code: u16, reason: &str, key: &str) -> FailureDetail {
    FailureDetail {
        status: Some(code),
        reason: reason_text(reason, key),
    }
}

/// A close that Google sent as an error: `http` picks the error class, while `code` and `reason`
/// become the detail.
fn close_failure(http: u16, code: u16, reason: &str, key: &str) -> LiveFailure {
    let failure = TransportFailure::Http {
        status: http,
        body: reason.to_owned(),
    };
    LiveFailure::Gemini(map_failure(&failure, key)).with_detail(close_detail(code, reason, key))
}

fn mentions(reason: &str, words: &[&str]) -> bool {
    let lower = reason.to_lowercase();
    words.iter().any(|word| lower.contains(word))
}

/// Classifies a close. `code` is `None` for a drop with no close frame; `after_setup` is true when
/// the close came before any server message other than `setupComplete`.
pub fn classify_close(
    code: Option<u16>,
    reason: &str,
    after_setup: bool,
    voice: &str,
    key: &str,
) -> CloseOutcome {
    match code {
        None | Some(1006) => CloseOutcome::Reconnect,
        Some(1000) | Some(1005) => CloseOutcome::Normal,
        Some(1007) if after_setup => CloseOutcome::Fail(
            LiveFailure::VoiceRejected {
                voice: voice.to_owned(),
            }
            .with_detail(close_detail(1007, reason, key)),
        ),
        Some(1008)
            if mentions(
                reason,
                &["credential", "api key", "permission", "unauthenticated"],
            ) =>
        {
            CloseOutcome::Fail(close_failure(401, 1008, reason, key))
        }
        Some(1008) if mentions(reason, &["inactiv", "idle", "timeout", "timed out"]) => {
            CloseOutcome::End(LiveEnd::IdleTimeout)
        }
        Some(1011)
            if mentions(
                reason,
                &["resource_exhausted", "quota", "rate limit", "429"],
            ) =>
        {
            CloseOutcome::Fail(close_failure(429, 1011, reason, key))
        }
        Some(1011) => CloseOutcome::Reconnect,
        Some(other) => CloseOutcome::Fail(
            LiveFailure::Gemini(GeminiError::Other { status: other })
                .with_detail(close_detail(other, reason, key)),
        ),
    }
}

#[cfg(test)]
#[path = "errors.test.rs"]
mod tests;
