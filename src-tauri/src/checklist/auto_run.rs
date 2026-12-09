// When a step's scheduled run is due. Pure: the instants come from the item and the caller's `now`,
// so the scheduler, the agent's `get` and the panel's payload all read the same answer.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use super::alarms::{Clock, SystemClock};
use super::model::{
    AutoRun, AutoRunWhen, Checklist, ChecklistFile, ChecklistItem, ItemStatus, TimeBox, TimerEntry,
    AUTO_RUN_LATE_MS,
};
use super::send_claims::HeldRun;
use super::time_box::due_at;
use super::timers::find_entry;
use crate::usage::timeutil::parse_iso_ms;

/// Each scheduled step's id and where its run stands.
pub type RunStates = Vec<(String, AutoRunState)>;

/// Where a step's scheduled run stands. The wire names are the lowercase variant names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AutoRunState {
    Off,
    Armed,
    Ran,
    Missed,
}

/// What the scheduler does with a step on this pass.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum RunPlan {
    Send,
    Miss,
    Hold,
    #[default]
    None,
}

/// The instant the run waits for, in UTC ms; `None` when the step has no run or the instant is not
/// known yet (a duration box has no due instant before the step starts).
pub fn run_instant(item: &ChecklistItem) -> Option<i64> {
    let AutoRun { when, at } = item.auto_run.as_ref()?;
    match when {
        AutoRunWhen::Due => due_at(item),
        AutoRunWhen::WindowStart => match item.time_box.as_ref()? {
            TimeBox::Window { start, .. } => parse_iso_ms(start),
            _ => None,
        },
        AutoRunWhen::At => at.as_deref().and_then(parse_iso_ms),
    }
}

fn stamp(value: Option<&String>) -> Option<i64> {
    value.and_then(|v| parse_iso_ms(v))
}

/// A stamp counts for an instant it is not older than, so an edit that moves the instant leaves the
/// run armed. A Run now before the instant stamps the instant itself, which counts at once.
fn stamped(stamp: Option<i64>, instant: i64) -> bool {
    stamp.is_some_and(|s| s >= instant)
}

pub fn state(item: &ChecklistItem, entry: Option<&TimerEntry>, now: i64) -> AutoRunState {
    if item.auto_run.is_none() {
        return AutoRunState::Off;
    }
    let Some(instant) = run_instant(item) else {
        return AutoRunState::Armed;
    };
    if stamped(entry.and_then(|e| stamp(e.run_fired_at.as_ref())), instant) {
        return AutoRunState::Ran;
    }
    let missed = stamped(entry.and_then(|e| stamp(e.run_missed_at.as_ref())), instant);
    if missed || now - instant > AUTO_RUN_LATE_MS {
        return AutoRunState::Missed;
    }
    AutoRunState::Armed
}

/// Each scheduled step's state, for the panel; a step with no run is left out.
pub fn states(file: &ChecklistFile, now: i64) -> RunStates {
    file.active
        .as_ref()
        .map_or_else(Vec::new, |list| run_states(list, file, now))
}

/// The same for `list`, which may be a copy not yet stored; the stamps are the file's.
pub fn run_states(list: &Checklist, file: &ChecklistFile, now: i64) -> RunStates {
    list.items
        .iter()
        .filter(|item| item.auto_run.is_some())
        .map(|item| {
            let entry = find_entry(file, &list.id, &item.id);
            (item.id.clone(), state(item, entry, now))
        })
        .collect()
}

/// The checklist as the renderer receives it: every step with a run also carries its `autoRunState`.
/// Derived at send time from the file's stamps, never stored.
pub fn checklist_json(list: &Checklist, runs: &[(String, AutoRunState)]) -> Value {
    let mut out = serde_json::json!(list);
    if let Some(items) = out["items"].as_array_mut() {
        for item in items {
            if let Some((_, state)) = runs.iter().find(|(id, _)| item["id"] == id.as_str()) {
                item["autoRunState"] = serde_json::json!(state);
            }
        }
    }
    out
}

/// The wall clock the renderer-bound states are read at.
pub fn now_ms() -> i64 {
    SystemClock.now_ms()
}

/// `first_pass` is the first look at a Session since the app started: what came due while Refract
/// was closed is missed, never sent late.
pub fn plan_run(
    item: &ChecklistItem,
    entry: Option<&TimerEntry>,
    now: i64,
    first_pass: bool,
) -> RunPlan {
    if item.status == ItemStatus::Complete {
        return RunPlan::None;
    }
    let Some(instant) = run_instant(item).filter(|&i| i <= now) else {
        return RunPlan::None;
    };
    let fired = entry.and_then(|e| stamp(e.run_fired_at.as_ref()));
    let missed = entry.and_then(|e| stamp(e.run_missed_at.as_ref()));
    if stamped(fired, instant) || stamped(missed, instant) {
        return RunPlan::None;
    }
    if first_pass || now - instant > AUTO_RUN_LATE_MS {
        RunPlan::Miss
    } else {
        RunPlan::Send
    }
}

/// What a pass knows about the sends already out in the Session being planned.
pub struct SendGate<'a> {
    /// A send is out: only one runs at a time per Session.
    pub busy: bool,
    /// Runs an earlier pass left waiting behind a send; they go out however late they now are.
    pub held: &'a HashSet<HeldRun>,
}

/// `plan_run` for a Session that may have a send out. While one is, a due run is neither sent nor
/// Missed: it is `Hold` the first time it is seen (so it is sent once the send is over) and left
/// alone afterwards. A run already late when first seen waits unnoted, so the late rule still
/// Misses it afterwards (the app was suspended, not busy).
pub fn plan_run_gated(
    item: &ChecklistItem,
    entry: Option<&TimerEntry>,
    now: i64,
    first_pass: bool,
    gate: &SendGate,
) -> RunPlan {
    let plan = plan_run(item, entry, now, first_pass);
    if plan == RunPlan::None {
        return plan;
    }
    let held = run_instant(item).is_some_and(|at| gate.held.contains(&(item.id.clone(), at)));
    match (gate.busy, plan, held) {
        (true, RunPlan::Send, false) => RunPlan::Hold,
        (true, _, _) => RunPlan::None,
        (false, RunPlan::Miss, true) if !first_pass => RunPlan::Send,
        _ => plan,
    }
}

#[cfg(test)]
#[path = "auto_run.test.rs"]
mod tests;
