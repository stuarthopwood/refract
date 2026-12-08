// Automatic handoff of a long Conversation (#2670): the pure decision and the texts. Wiring into the
// turn-settled path, the notice queue and the restart lives with the agent, not here.

use crate::omp::token_guard::counter::{AUTO_HANDOFF_CALLS, AUTO_HANDOFF_GRACE};

/// Per-Conversation handoff bookkeeping; `reset` gives a new Conversation a clean slate.
#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct State {
    /// The call count when the notice was queued; the grace counts from here, not from 500.
    pub notified_at_calls: Option<u32>,
    pub in_progress: bool,
    pub done: bool,
    /// An automatic handoff failed: no automatic retry, but the manual button still works.
    pub failed: bool,
}

/// What the next settled turn should do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Idle,
    Notify,
    Wait,
    Force,
}

impl State {
    /// Claims the one automatic handoff of this Conversation.
    pub fn begin(&mut self) -> bool {
        if self.in_progress || self.done || self.failed {
            return false;
        }
        self.in_progress = true;
        true
    }

    /// Claims a handoff the developer asked for; a failed automatic attempt does not block it.
    pub fn begin_manual(&mut self) -> bool {
        if self.in_progress || self.done {
            return false;
        }
        self.in_progress = true;
        true
    }

    pub fn finish_ok(&mut self) {
        self.in_progress = false;
        self.done = true;
    }

    pub fn finish_failed(&mut self) {
        self.in_progress = false;
        self.failed = true;
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

/// The decision at a settled turn. Turning the setting off stops the notice and the forced path at
/// once; a handoff already running, finished or failed leaves the Conversation alone.
pub fn next_step(state: &State, calls: u32, setting_on: bool) -> Step {
    if !setting_on || state.in_progress || state.done || state.failed {
        return Step::Idle;
    }
    match state.notified_at_calls {
        None if calls >= AUTO_HANDOFF_CALLS => Step::Notify,
        None => Step::Idle,
        Some(at) if calls >= at.saturating_add(AUTO_HANDOFF_GRACE) => Step::Force,
        Some(_) => Step::Wait,
    }
}

/// The one-line notice the agent sees once, at the threshold.
pub fn notice_text(calls: u32) -> String {
    format!(
        "Long conversation: this Conversation has made {calls} model calls. Refract will hand it \
off to a fresh Conversation after {AUTO_HANDOFF_GRACE} more; to choose the summary yourself, call \
refract_handoff with the goal, the current state and the next steps."
    )
}

/// The new Conversation's first turn: the summary, then the cue to carry on.
pub fn first_turn_text(summary: &str) -> String {
    format!("{}\n\ncontinue", summary.trim_end())
}

/// Marks a summary Refract wrote because the agent did not hand off itself.
pub fn forced_summary(summary: &str, forced: bool) -> String {
    if forced {
        format!(
            "(Refract forced this handoff: no summary was handed in within {AUTO_HANDOFF_GRACE} \
calls.)\n\n{summary}"
        )
    } else {
        summary.to_string()
    }
}

#[cfg(test)]
#[path = "auto_handoff.test.rs"]
mod tests;

#[cfg(test)]
#[path = "auto_handoff_fail.test.rs"]
mod fail_tests;
