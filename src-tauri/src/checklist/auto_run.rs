// When a step's scheduled run is due. Pure: the instants come from the item and the caller's `now`,
// so the scheduler, the agent's `get` and the panel's payload all read the same answer.

use serde::Serialize;

use super::model::{
    AutoRun, AutoRunWhen, ChecklistItem, ItemStatus, TimeBox, TimerEntry, AUTO_RUN_LATE_MS,
};
use super::time_box::due_at;
use crate::usage::timeutil::parse_iso_ms;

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
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunPlan {
    Send,
    Miss,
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

/// A stamp counts only for an instant that has come and that it is not older than, so an edit that
/// moves the instant leaves the run armed.
fn stamped(stamp: Option<i64>, instant: i64, now: i64) -> bool {
    instant <= now && stamp.is_some_and(|s| s >= instant)
}

pub fn state(item: &ChecklistItem, entry: Option<&TimerEntry>, now: i64) -> AutoRunState {
    if item.auto_run.is_none() {
        return AutoRunState::Off;
    }
    let Some(instant) = run_instant(item) else {
        return AutoRunState::Armed;
    };
    if stamped(
        entry.and_then(|e| stamp(e.run_fired_at.as_ref())),
        instant,
        now,
    ) {
        return AutoRunState::Ran;
    }
    let missed = stamped(
        entry.and_then(|e| stamp(e.run_missed_at.as_ref())),
        instant,
        now,
    );
    if missed || now - instant > AUTO_RUN_LATE_MS {
        return AutoRunState::Missed;
    }
    AutoRunState::Armed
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
    if stamped(fired, instant, now) || stamped(missed, instant, now) {
        return RunPlan::None;
    }
    if first_pass || now - instant > AUTO_RUN_LATE_MS {
        RunPlan::Miss
    } else {
        RunPlan::Send
    }
}

#[cfg(test)]
#[path = "auto_run.test.rs"]
mod tests;
