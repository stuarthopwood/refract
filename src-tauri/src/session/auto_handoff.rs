// Automatic handoff of a long Conversation (#2670): the pure decision and the texts. Wiring into the
// turn-settled path, the notice queue and the restart lives with the agent, not here.

use std::sync::atomic::{AtomicBool, Ordering};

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
    /// The setting was off when the Conversation began: turning it on later does not apply to it.
    pub off_at_start: bool,
    /// `refract_handoff` was accepted: the handoff starts at the next settled turn, never mid-turn.
    pub tool_requested: bool,
    /// The summary the agent handed in with `refract_handoff`; used instead of asking for one.
    pub handed_summary: Option<String>,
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
    pub fn for_conversation(setting_on: bool) -> Self {
        Self {
            off_at_start: !setting_on,
            ..Self::default()
        }
    }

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

    /// Releases a failed manual claim; unlike `finish_failed` it leaves automatic handoff on.
    pub fn finish_manual_failed(&mut self) {
        self.in_progress = false;
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

/// The decision at a settled turn. Turning the setting off stops the notice and the forced path at
/// once; a handoff already running, finished or failed leaves the Conversation alone.
pub fn next_step(state: &State, calls: u32, setting_on: bool) -> Step {
    next_step_with(state, calls, setting_on, effective_threshold())
}

/// `next_step` with the notice threshold passed in, so tests never read the debug-only override.
pub fn next_step_with(state: &State, calls: u32, setting_on: bool, threshold: u32) -> Step {
    if !setting_on || state.off_at_start || state.in_progress || state.done || state.failed {
        return Step::Idle;
    }
    match state.notified_at_calls {
        None if calls >= threshold => Step::Notify,
        None => Step::Idle,
        Some(at) if calls >= at.saturating_add(AUTO_HANDOFF_GRACE) => Step::Force,
        Some(_) => Step::Wait,
    }
}

/// `next_step`, except a forced handoff waits while a turn is running: it would cut the turn off.
pub fn next_step_at(state: &State, calls: u32, setting_on: bool, mid_turn: bool) -> Step {
    next_step_at_with(state, calls, setting_on, mid_turn, effective_threshold())
}

fn next_step_at_with(
    state: &State,
    calls: u32,
    setting_on: bool,
    mid_turn: bool,
    threshold: u32,
) -> Step {
    match next_step_with(state, calls, setting_on, threshold) {
        Step::Force if mid_turn => Step::Wait,
        step => step,
    }
}

/// What a settled turn does about the handoff.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Settle {
    Nothing,
    Notify,
    Run { forced: bool },
}

/// A tool request wins over the count: the agent chose to hand off, so it is not forced. It still
/// waits for a quiet settle and is ignored when the setting is off or a handoff already ran.
pub fn at_settle(state: &State, calls: u32, setting_on: bool, mid_turn: bool) -> Settle {
    at_settle_with(state, calls, setting_on, mid_turn, effective_threshold())
}

/// `at_settle` with the notice threshold passed in.
pub fn at_settle_with(
    state: &State,
    calls: u32,
    setting_on: bool,
    mid_turn: bool,
    threshold: u32,
) -> Settle {
    let claimable = !(state.in_progress || state.done || state.failed || state.off_at_start);
    if state.tool_requested && setting_on && claimable && !mid_turn {
        return Settle::Run { forced: false };
    }
    match next_step_at_with(state, calls, setting_on, mid_turn, threshold) {
        Step::Notify => Settle::Notify,
        Step::Force => Settle::Run { forced: true },
        Step::Idle | Step::Wait => Settle::Nothing,
    }
}

/// The call count that triggers the notice. Only a debug build honours the override, so a shipped
/// Refract cannot be pushed into handing off early by an environment variable.
pub fn threshold(is_debug: bool, env_value: Option<&str>) -> u32 {
    env_value
        .filter(|_| is_debug)
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|&value| value > 0)
        .unwrap_or(AUTO_HANDOFF_CALLS)
}

pub fn effective_threshold() -> u32 {
    #[cfg(debug_assertions)]
    let env_value = std::env::var("REFRACT_TEST_AUTO_HANDOFF_CALLS").ok();
    #[cfg(not(debug_assertions))]
    let env_value: Option<String> = None;
    threshold(cfg!(debug_assertions), env_value.as_deref())
}

/// Whether the launch of the new Conversation is made to fail, for the live check of the recovery.
pub fn fail_launch_seam(is_debug: bool, env_value: Option<&str>) -> bool {
    is_debug && env_value == Some("1")
}

/// True once, when a debug build is asked to fail the launch; a shipped Refract never does.
pub fn take_launch_failure() -> bool {
    static USED: AtomicBool = AtomicBool::new(false);
    let env_value = if cfg!(debug_assertions) {
        std::env::var("REFRACT_TEST_AUTO_HANDOFF_FAIL_LAUNCH").ok()
    } else {
        None
    };
    take_launch_failure_with(cfg!(debug_assertions), env_value.as_deref(), &USED)
}

/// The one-shot rule with its flag passed in; the flag is spent only when the seam is actually on.
fn take_launch_failure_with(is_debug: bool, env_value: Option<&str>, used: &AtomicBool) -> bool {
    fail_launch_seam(is_debug, env_value) && !used.swap(true, Ordering::SeqCst)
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

#[cfg(test)]
#[path = "auto_handoff_settings.test.rs"]
mod settings_tests;

#[cfg(test)]
#[path = "auto_handoff_settle.test.rs"]
mod settle_tests;

#[cfg(test)]
#[path = "auto_handoff_seam.test.rs"]
mod seam_tests;
