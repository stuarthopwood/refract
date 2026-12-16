// Keeps the connection alive while the microphone is open: Gemini closes a Live socket after 120 s
// without a client message, and a protocol Pong does not reset that timer.
use std::sync::Arc;
use std::time::Duration;

use super::clock::Clock;

/// Longest the client stays quiet before a silence frame goes out.
pub const SILENCE_INTERVAL: Duration = Duration::from_secs(5);

/// Gemini's inactivity limit; the interval above keeps the session far below it.
pub const INACTIVITY_LIMIT: Duration = Duration::from_secs(120);

/// 100 ms of 16 kHz mono PCM16.
pub const SILENCE_FRAME_BYTES: usize = 3_200;

/// Something that happened on the socket; only a client message counts as activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Traffic {
    ClientMessage,
    Pong,
    ServerMessage,
}

/// Decides when a silence frame is due.
pub struct Keepalive {
    clock: Arc<dyn Clock>,
    last_client_message: Duration,
}

impl Keepalive {
    /// Starts the quiet period now.
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        let last_client_message = clock.now();
        Self {
            clock,
            last_client_message,
        }
    }

    /// Notes traffic; only a client message restarts the quiet period.
    pub fn record(&mut self, traffic: Traffic) {
        if traffic == Traffic::ClientMessage {
            self.last_client_message = self.clock.now();
        }
    }

    /// How long until a silence frame is due; zero when it already is.
    pub fn time_until_due(&self) -> Duration {
        let quiet = self.clock.now().saturating_sub(self.last_client_message);
        SILENCE_INTERVAL.saturating_sub(quiet)
    }

    /// The silence frame (raw PCM16) when one is due, counted as a client message.
    pub fn due(&mut self) -> Option<Vec<u8>> {
        if !self.time_until_due().is_zero() {
            return None;
        }
        self.record(Traffic::ClientMessage);
        Some(vec![0; SILENCE_FRAME_BYTES])
    }
}

#[cfg(test)]
#[path = "keepalive.test.rs"]
mod tests;
