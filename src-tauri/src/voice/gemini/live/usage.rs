// One usage record per Live session: when it ran, how much audio went each way, Gemini's token
// counts and why it ended. The record has no transcript text by construction.
use serde::Serialize;

use super::wire::UsageMetadata;
use crate::usage::voice_recorder::VoiceCounts;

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

/// What a running session has used so far; cumulative across resumed sockets.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UsageProgress {
    pub audio_seconds: f64,
    pub counts: VoiceCounts,
}

/// Where session records go. Only `record` is required; the other hooks let a sink that keeps a
/// row open (the voice usage recorder) follow a session from its start.
pub trait UsageSink: Send + Sync {
    /// Keeps one record. Called once per session.
    fn record(&self, record: UsageRecord) -> Result<(), UsageSinkError>;

    /// The session opened, before any audio moves.
    fn started(&self, _model: &str) {}

    /// Gemini reported usage; the numbers replace the previous ones.
    fn progress(&self, _progress: UsageProgress) {}

    /// The session task ended without calling `record` (it panicked); a sink holding an open row
    /// closes it. Called for every session task, so it must do nothing after `record`.
    fn abandoned(&self) {}
}

#[derive(Debug, Clone, Copy, Default)]
struct Tokens {
    input: u64,
    output: u64,
    total: u64,
    counts: VoiceCounts,
}

impl Tokens {
    fn plus(self, other: Tokens) -> Tokens {
        Tokens {
            input: self.input + other.input,
            output: self.output + other.output,
            total: self.total + other.total,
            counts: VoiceCounts {
                input_audio: self
                    .counts
                    .input_audio
                    .saturating_add(other.counts.input_audio),
                output_audio: self
                    .counts
                    .output_audio
                    .saturating_add(other.counts.output_audio),
                input_text: self
                    .counts
                    .input_text
                    .saturating_add(other.counts.input_text),
                output_text: self
                    .counts
                    .output_text
                    .saturating_add(other.counts.output_text),
            },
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
            counts: usage.counts,
        };
    }

    /// The numbers so far, with the wall-clock session length at `now_ms`.
    pub fn progress(&self, now_ms: i64) -> UsageProgress {
        UsageProgress {
            audio_seconds: elapsed_seconds(self.started_at, now_ms),
            counts: self
                .earlier_connections
                .plus(self.current_connection)
                .counts,
        }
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

/// Session length in seconds, the figure the usage table keeps as `audio_seconds`.
pub fn elapsed_seconds(started_at: i64, ended_at: i64) -> f64 {
    (ended_at - started_at).max(0) as f64 / 1000.0
}

#[cfg(test)]
pub use fake::FakeUsageSink;

#[cfg(test)]
mod fake {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Mutex;

    use super::{UsageProgress, UsageRecord, UsageSink, UsageSinkError};

    /// Keeps every call in memory; `fail` makes `record` fail, `panic_on_progress` makes the
    /// session task panic on the next `usageMetadata`.
    #[derive(Default)]
    pub struct FakeUsageSink {
        pub records: Mutex<Vec<UsageRecord>>,
        pub fail: bool,
        pub started: Mutex<Vec<String>>,
        pub progress: Mutex<Vec<UsageProgress>>,
        pub abandoned: AtomicUsize,
        pub panic_on_progress: AtomicBool,
    }

    impl UsageSink for FakeUsageSink {
        fn record(&self, record: UsageRecord) -> Result<(), UsageSinkError> {
            if self.fail {
                return Err(UsageSinkError);
            }
            self.records.lock().unwrap().push(record);
            Ok(())
        }

        fn started(&self, model: &str) {
            self.started.lock().unwrap().push(model.to_owned());
        }

        fn progress(&self, progress: UsageProgress) {
            assert!(
                !self.panic_on_progress.load(Ordering::SeqCst),
                "the sink was told to panic"
            );
            self.progress.lock().unwrap().push(progress);
        }

        fn abandoned(&self) {
            self.abandoned.fetch_add(1, Ordering::SeqCst);
        }
    }
}

#[cfg(test)]
#[path = "usage.test.rs"]
mod tests;
