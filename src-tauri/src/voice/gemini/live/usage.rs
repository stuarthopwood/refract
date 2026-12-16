// One usage record per Live session: when it ran, how much audio went each way, Gemini's token
// counts and why it ended. The record has no transcript text by construction.
use serde::Serialize;

use super::wire::UsageMetadata;

/// Bytes per second of the 16 kHz mono PCM16 microphone stream.
pub const INPUT_BYTES_PER_SECOND: f64 = 32_000.0;
/// Bytes per second of the 24 kHz mono PCM16 reply stream.
pub const OUTPUT_BYTES_PER_SECOND: f64 = 48_000.0;

/// Why a session ended; `voice:liveEnded` carries the same words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EndReason {
    User,
    IdleTimeout,
    Limit,
    Error,
}

/// What one finished session cost. Times are milliseconds since the epoch.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRecord {
    pub session_id: String,
    pub model: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub input_audio_seconds: f64,
    pub output_audio_seconds: f64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
    pub end_reason: EndReason,
}

/// The sink could not keep the record.
#[derive(Debug, thiserror::Error)]
#[error("the usage record was not saved")]
pub struct UsageSinkError;

/// Where session records go; the #2933 recorder is the real one once it is on `main`.
pub trait UsageSink: Send + Sync {
    /// Keeps one record. Called once per session.
    fn record(&self, record: UsageRecord) -> Result<(), UsageSinkError>;
}

#[derive(Debug, Clone, Copy, Default)]
struct Tokens {
    input: u64,
    output: u64,
    total: u64,
}

impl Tokens {
    fn plus(self, other: Tokens) -> Tokens {
        Tokens {
            input: self.input + other.input,
            output: self.output + other.output,
            total: self.total + other.total,
        }
    }
}

/// Accumulates one session's numbers as it runs.
pub struct UsageTracker {
    session_id: String,
    model: String,
    started_at: i64,
    input_bytes: u64,
    output_bytes: u64,
    // Gemini counts per connection, so a resumed socket starts again from zero.
    earlier_connections: Tokens,
    current_connection: Tokens,
}

impl UsageTracker {
    /// Starts counting a session that began at `started_at`.
    pub fn new(session_id: impl Into<String>, model: impl Into<String>, started_at: i64) -> Self {
        Self {
            session_id: session_id.into(),
            model: model.into(),
            started_at,
            input_bytes: 0,
            output_bytes: 0,
            earlier_connections: Tokens::default(),
            current_connection: Tokens::default(),
        }
    }

    /// Microphone audio sent to Gemini.
    pub fn add_input_audio(&mut self, bytes: usize) {
        self.input_bytes += bytes as u64;
    }

    /// Reply audio received from Gemini.
    pub fn add_output_audio(&mut self, bytes: usize) {
        self.output_bytes += bytes as u64;
    }

    /// `usageMetadata` is cumulative for the connection, so the newest frame replaces the last.
    pub fn apply(&mut self, usage: &UsageMetadata) {
        self.current_connection = Tokens {
            input: usage.prompt_token_count,
            output: usage.response_token_count,
            total: usage.total_token_count,
        };
    }

    /// The socket closed for a resume: its counts are final and the next socket starts at zero.
    pub fn connection_closed(&mut self) {
        self.earlier_connections = self.earlier_connections.plus(self.current_connection);
        self.current_connection = Tokens::default();
    }

    /// The finished record; consumes the tracker so a session cannot report twice.
    pub fn finish(self, ended_at: i64, end_reason: EndReason) -> UsageRecord {
        let tokens = self.earlier_connections.plus(self.current_connection);
        UsageRecord {
            session_id: self.session_id,
            model: self.model,
            started_at: self.started_at,
            ended_at,
            input_audio_seconds: self.input_bytes as f64 / INPUT_BYTES_PER_SECOND,
            output_audio_seconds: self.output_bytes as f64 / OUTPUT_BYTES_PER_SECOND,
            input_tokens: tokens.input,
            output_tokens: tokens.output,
            total_tokens: tokens.total,
            end_reason,
        }
    }
}

/// Hands the record to the sink. A sink failure is logged and returned as `false`; the session
/// ends the same either way.
pub fn report(sink: &dyn UsageSink, record: UsageRecord) -> bool {
    match sink.record(record) {
        Ok(()) => true,
        Err(_) => {
            log::warn!("voice usage record was not saved");
            false
        }
    }
}

#[cfg(test)]
pub use fake::FakeUsageSink;

#[cfg(test)]
mod fake {
    use std::sync::Mutex;

    use super::{UsageRecord, UsageSink, UsageSinkError};

    /// Keeps records in memory; `fail` makes every call fail.
    #[derive(Default)]
    pub struct FakeUsageSink {
        pub records: Mutex<Vec<UsageRecord>>,
        pub fail: bool,
    }

    impl UsageSink for FakeUsageSink {
        fn record(&self, record: UsageRecord) -> Result<(), UsageSinkError> {
            if self.fail {
                return Err(UsageSinkError);
            }
            self.records.lock().unwrap().push(record);
            Ok(())
        }
    }
}

#[cfg(test)]
#[path = "usage.test.rs"]
mod tests;
