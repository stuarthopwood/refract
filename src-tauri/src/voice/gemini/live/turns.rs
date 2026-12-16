// Turns Gemini's transcription chunks into voice turns. The turns go to a Refract-owned store and
// are merged into the chat at read time; `omp/transcript.rs` only builds items from OMP history, so
// nothing here ever reaches the OMP session file.
use std::io;

use super::clock::BoxFuture;
use crate::store::voice_turns::{VoiceRole, VoiceTurn};

/// Where finished voice turns are stored; the voice-turn store implements it.
pub trait VoiceTurnSink: Send + Sync {
    /// Stores one turn and returns it as saved. `at` is milliseconds since the epoch.
    fn append<'a>(
        &'a self,
        session_id: &'a str,
        role: VoiceRole,
        text: &'a str,
        at: i64,
    ) -> BoxFuture<'a, io::Result<VoiceTurn>>;
}

impl VoiceTurnSink for crate::store::voice_turns::VoiceTurnStore {
    fn append<'a>(
        &'a self,
        session_id: &'a str,
        role: VoiceRole,
        text: &'a str,
        at: i64,
    ) -> BoxFuture<'a, io::Result<VoiceTurn>> {
        Box::pin(Self::append(self, session_id, role, text, at))
    }
}

/// What a flush saved and how many turns the store refused.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Flushed {
    pub written: Vec<VoiceTurn>,
    pub failed: usize,
}

/// Most transcript text kept for one turn; Gemini can stream far more, and a flush stores it whole.
const TURN_LIMIT_BYTES: usize = 32 * 1024;

struct Segment {
    role: VoiceRole,
    text: String,
    at: i64,
}

/// Collects transcription chunks until the turn ends.
pub struct TurnBuffer {
    session_id: String,
    segments: Vec<Segment>,
    /// Text bytes held in `segments`, so the cap needs no walk.
    held: usize,
}

impl TurnBuffer {
    /// An empty buffer for one Live session.
    pub fn new(session_id: impl Into<String>) -> Self {
        Self {
            session_id: session_id.into(),
            segments: Vec::new(),
            held: 0,
        }
    }

    /// Adds a chunk; neighbours from the same speaker join into one turn. `at` is when it arrived.
    /// Past 32 KB for the turn the head is kept and the rest is dropped.
    pub fn push(&mut self, role: VoiceRole, text: &str, at: i64) {
        let mut end = text.len().min(TURN_LIMIT_BYTES - self.held);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        let text = &text[..end];
        if text.is_empty() {
            return;
        }
        self.held += text.len();
        match self.segments.last_mut() {
            Some(last) if last.role == role => last.text.push_str(text),
            _ => self.segments.push(Segment {
                role,
                text: text.to_owned(),
                at,
            }),
        }
    }

    /// Writes the collected turns in arrival order, skipping blank ones, then empties the buffer.
    /// A store failure drops that turn (never retried, never fails the session) and is counted.
    pub async fn flush(&mut self, sink: &dyn VoiceTurnSink) -> Flushed {
        let mut flushed = Flushed::default();
        self.held = 0;
        for segment in std::mem::take(&mut self.segments) {
            let text = segment.text.trim();
            if text.is_empty() {
                continue;
            }
            match sink
                .append(&self.session_id, segment.role, text, segment.at)
                .await
            {
                Ok(turn) => flushed.written.push(turn),
                Err(err) => {
                    // The transcript is never logged; the error kind is enough to diagnose.
                    log::warn!("voice turn not saved: {:?}", err.kind());
                    flushed.failed += 1;
                }
            }
        }
        flushed
    }
}

#[cfg(test)]
pub use fake::FakeVoiceTurnSink;

#[cfg(test)]
mod fake {
    use std::io;
    use std::sync::Mutex;

    use super::{BoxFuture, VoiceTurnSink};
    use crate::store::voice_turns::{VoiceRole, VoiceTurn};

    /// Records appended turns; `fail_when` makes a matching text fail.
    #[derive(Default)]
    pub struct FakeVoiceTurnSink {
        pub turns: Mutex<Vec<VoiceTurn>>,
        pub fail_text: Mutex<Option<String>>,
    }

    impl VoiceTurnSink for FakeVoiceTurnSink {
        fn append<'a>(
            &'a self,
            session_id: &'a str,
            role: VoiceRole,
            text: &'a str,
            at: i64,
        ) -> BoxFuture<'a, io::Result<VoiceTurn>> {
            Box::pin(async move {
                if self.fail_text.lock().unwrap().as_deref() == Some(text) {
                    return Err(io::Error::other("disk full"));
                }
                let mut turns = self.turns.lock().unwrap();
                let turn = VoiceTurn {
                    id: format!("turn-{}", turns.len() + 1),
                    live_session_id: session_id.to_owned(),
                    role,
                    text: text.to_owned(),
                    at,
                };
                turns.push(turn.clone());
                Ok(turn)
            })
        }
    }
}

#[cfg(test)]
#[path = "turns.test.rs"]
mod tests;
