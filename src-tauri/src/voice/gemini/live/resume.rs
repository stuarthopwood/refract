// Session resumption: keeps the latest resume handle, plans each reconnect (goAway or a dropped
// socket) and buffers microphone audio while the socket is down. Pure state; the session drives it.
use std::collections::VecDeque;
use std::fmt;
use std::time::Duration;

/// Waits before each reconnect attempt after a drop; a fourth failure ends the session.
pub const BACKOFF: [Duration; 3] = [
    Duration::from_millis(250),
    Duration::from_secs(1),
    Duration::from_secs(3),
];

/// How long Gemini honours a resume handle.
pub const HANDLE_TTL: Duration = Duration::from_secs(2 * 60 * 60);

/// Microphone audio kept while reconnecting.
pub const GAP_BUFFER: Duration = Duration::from_secs(2);

/// 16 kHz mono PCM16 is 32 bytes per millisecond.
pub const GAP_BUFFER_BYTES: usize = 2_000 * 32;

/// Why a reconnect cycle started.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// The server announced the connection will close after `time_left`.
    GoAway { time_left: Duration },
    /// The socket dropped without warning.
    Dropped,
}

/// Why resuming gave up; every cause ends the conversation as a `limit`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResumeEnd {
    NoHandle,
    HandleExpired,
    Exhausted,
    DeadlineMissed,
}

/// What to do next in a reconnect cycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Wait `after`, then connect with the handle.
    Connect {
        after: Duration,
    },
    End(ResumeEnd),
}

/// Why a connection attempt may not start yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttemptBlocked {
    /// A second socket on one handle makes Gemini close both with 1008.
    OldSocketOpen,
    NotReconnecting,
    Ended(ResumeEnd),
}

struct StoredHandle {
    value: String,
    issued_at: Duration,
}

struct Cycle {
    deadline: Option<Duration>,
    failures: usize,
    immediate_first: bool,
    old_socket_closed: bool,
}

impl Cycle {
    fn next_delay(&self) -> Option<Duration> {
        if self.immediate_first {
            match self.failures {
                0 => Some(Duration::ZERO),
                n => BACKOFF.get(n - 1).copied(),
            }
        } else {
            BACKOFF.get(self.failures).copied()
        }
    }
}

/// The resume handle and the current reconnect cycle.
#[derive(Default)]
pub struct Resumption {
    handle: Option<StoredHandle>,
    cycle: Option<Cycle>,
}

impl fmt::Debug for Resumption {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Resumption")
            .field("handle", &self.handle.as_ref().map(|_| "<redacted>"))
            .field("reconnecting", &self.cycle.is_some())
            .finish()
    }
}

impl Resumption {
    /// No handle and no reconnect in progress.
    pub fn new() -> Self {
        Self::default()
    }

    /// Applies a `sessionResumptionUpdate`; a handle that is not resumable is dropped, not kept.
    pub fn handle_update(&mut self, now: Duration, new_handle: Option<&str>, resumable: bool) {
        if !resumable {
            self.handle = None;
            return;
        }
        if let Some(value) = new_handle.filter(|value| !value.is_empty()) {
            self.handle = Some(StoredHandle {
                value: value.to_owned(),
                issued_at: now,
            });
        }
    }

    /// The handle to resume with, unless there is none or it has expired.
    pub fn handle(&self, now: Duration) -> Option<&str> {
        self.valid_handle(now).ok()
    }

    /// Starts a reconnect cycle and returns its first step; the old socket is still open.
    pub fn begin(&mut self, now: Duration, trigger: Trigger) -> Step {
        if let Err(end) = self.valid_handle(now) {
            self.cycle = None;
            return Step::End(end);
        }
        let (deadline, immediate_first) = match trigger {
            Trigger::GoAway { time_left } => (Some(now + time_left), true),
            Trigger::Dropped => (None, false),
        };
        self.cycle = Some(Cycle {
            deadline,
            failures: 0,
            immediate_first,
            old_socket_closed: false,
        });
        self.schedule(now)
    }

    /// The previous socket has fully closed, so a new one may open.
    pub fn old_socket_closed(&mut self) {
        if let Some(cycle) = self.cycle.as_mut() {
            cycle.old_socket_closed = true;
        }
    }

    /// Permission to open the new socket: the handle to send, or why not yet.
    pub fn start_attempt(&self, now: Duration) -> Result<String, AttemptBlocked> {
        let cycle = self.cycle.as_ref().ok_or(AttemptBlocked::NotReconnecting)?;
        if !cycle.old_socket_closed {
            return Err(AttemptBlocked::OldSocketOpen);
        }
        self.valid_handle(now)
            .map(str::to_owned)
            .map_err(AttemptBlocked::Ended)
    }

    /// The attempt failed; the next step, or the end.
    pub fn attempt_failed(&mut self, now: Duration) -> Step {
        match self.cycle.as_mut() {
            Some(cycle) => {
                cycle.failures += 1;
                self.schedule(now)
            }
            None => Step::End(ResumeEnd::Exhausted),
        }
    }

    /// The new socket is set up; the cycle is over and the next drop starts a fresh one.
    pub fn connected(&mut self) {
        self.cycle = None;
    }

    fn schedule(&mut self, now: Duration) -> Step {
        let Some(cycle) = self.cycle.as_ref() else {
            return Step::End(ResumeEnd::Exhausted);
        };
        let step = match cycle.next_delay() {
            None => Step::End(ResumeEnd::Exhausted),
            Some(delay) if cycle.deadline.is_some_and(|d| now + delay >= d) => {
                Step::End(ResumeEnd::DeadlineMissed)
            }
            Some(delay) => Step::Connect { after: delay },
        };
        if matches!(step, Step::End(_)) {
            self.cycle = None;
        }
        step
    }

    fn valid_handle(&self, now: Duration) -> Result<&str, ResumeEnd> {
        let stored = self.handle.as_ref().ok_or(ResumeEnd::NoHandle)?;
        if now.saturating_sub(stored.issued_at) >= HANDLE_TTL {
            return Err(ResumeEnd::HandleExpired);
        }
        Ok(&stored.value)
    }
}

/// The newest `GAP_BUFFER` of microphone audio captured while the socket was down.
#[derive(Default)]
pub struct GapBuffer {
    chunks: VecDeque<Vec<u8>>,
    bytes: usize,
}

impl GapBuffer {
    /// Empty.
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a PCM16 chunk, dropping the oldest audio once more than two seconds are held.
    pub fn push(&mut self, chunk: Vec<u8>) {
        self.bytes += chunk.len();
        self.chunks.push_back(chunk);
        while self.bytes > GAP_BUFFER_BYTES {
            let excess = self.bytes - GAP_BUFFER_BYTES;
            let Some(front) = self.chunks.front_mut() else {
                break;
            };
            // Cutting on an even byte keeps PCM16 samples aligned.
            let cut = (excess + excess % 2).min(front.len());
            front.drain(..cut);
            self.bytes -= cut;
            if front.is_empty() {
                self.chunks.pop_front();
            }
        }
    }

    /// Bytes currently held.
    pub fn len_bytes(&self) -> usize {
        self.bytes
    }

    /// Hands back the audio, oldest first, to send after `setupComplete`.
    pub fn drain(&mut self) -> Vec<Vec<u8>> {
        self.bytes = 0;
        self.chunks.drain(..).collect()
    }
}

#[cfg(test)]
#[path = "resume.test.rs"]
mod tests;
