// Maps how a Live socket ended (upgrade status, close code and reason) to what the session does
// next and what the renderer shows. No message ever carries the key, a URL or a raw body.
use super::super::errors::{map_failure, TransportFailure};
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
}

impl LiveFailure {
    /// The code the renderer maps to its own text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Gemini(error) => error.code(),
            Self::VoiceRejected { .. } => "gemini_voice_rejected",
            Self::LocalUnavailable => "live_local_unavailable",
            Self::AgentGone => "live_agent_gone",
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
        }
    }

    /// The failure for a Gemini-selected start with no key.
    pub fn missing_key() -> Self {
        Self::Gemini(GeminiError::MissingKey)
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
        Some(1007) if after_setup => CloseOutcome::Fail(LiveFailure::VoiceRejected {
            voice: voice.to_owned(),
        }),
        Some(1008)
            if mentions(
                reason,
                &["credential", "api key", "permission", "unauthenticated"],
            ) =>
        {
            CloseOutcome::Fail(upgrade_failure(
                &TransportFailure::Http {
                    status: 401,
                    body: String::new(),
                },
                key,
            ))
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
            CloseOutcome::Fail(upgrade_failure(
                &TransportFailure::Http {
                    status: 429,
                    // The server's reason text is never echoed; only the status class is shown.
                    body: String::new(),
                },
                key,
            ))
        }
        Some(1011) => CloseOutcome::Reconnect,
        Some(other) => {
            CloseOutcome::Fail(LiveFailure::Gemini(GeminiError::Other { status: other }))
        }
    }
}

#[cfg(test)]
#[path = "errors.test.rs"]
mod tests;
