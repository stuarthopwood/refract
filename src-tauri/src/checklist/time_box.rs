// Where a step stands against its time box. Pure: the instants come from the item and the caller's
// `now`, nothing here is stored (FR-644), so the scheduler, the agent's `get` and the panel's
// TypeScript mirror all read the same numbers (one golden fixture pins both).

use super::model::{ChecklistItem, ItemStatus, TimeBox, DEFAULT_WARN_MINUTES};
use crate::usage::timeutil::parse_iso_ms;

const MINUTE_MS: i64 = 60_000;

/// `state` order is the row's life: waiting, counting down, warned, over, finished.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TimeState {
    None,
    NotStarted,
    StartsIn,
    Running,
    Warning,
    Overdue,
    Done,
}

impl TimeState {
    /// The wire name, shared with the TypeScript mirror.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::NotStarted => "not_started",
            Self::StartsIn => "starts_in",
            Self::Running => "running",
            Self::Warning => "warning",
            Self::Overdue => "overdue",
            Self::Done => "done",
        }
    }
}

fn instant(value: Option<&String>) -> Option<i64> {
    value.and_then(|v| parse_iso_ms(v))
}

/// The instant the box ends, in UTC ms: a duration only counts while the step runs, a window ends
/// at `end`.
pub fn due_at(item: &ChecklistItem) -> Option<i64> {
    match item.time_box.as_ref()? {
        TimeBox::Due { at } => parse_iso_ms(at),
        TimeBox::Window { end, .. } => parse_iso_ms(end),
        TimeBox::Duration { minutes } => {
            if item.status != ItemStatus::InProgress {
                return None;
            }
            Some(instant(item.started_at.as_ref())? + i64::from(*minutes) * MINUTE_MS)
        }
    }
}

/// When the box begins: a window's `start`, the moment a duration step started.
fn box_start(item: &ChecklistItem) -> Option<i64> {
    match item.time_box.as_ref()? {
        TimeBox::Window { start, .. } => parse_iso_ms(start),
        TimeBox::Duration { .. } => instant(item.started_at.as_ref()),
        TimeBox::Due { .. } => None,
    }
}

/// Due minus the warning, never before the box's own start; `None` for a warning of 0.
pub fn warn_at(item: &ChecklistItem) -> Option<i64> {
    let due = due_at(item)?;
    let minutes = item
        .alarm
        .as_ref()
        .and_then(|a| a.warn_minutes)
        .unwrap_or(DEFAULT_WARN_MINUTES);
    if minutes == 0 {
        return None;
    }
    let at = due - i64::from(minutes) * MINUTE_MS;
    Some(box_start(item).map_or(at, |start| at.max(start)))
}

/// Seconds from `startedAt` to `completedAt`; `None` unless the step was both started and completed.
pub fn time_taken_seconds(item: &ChecklistItem) -> Option<i64> {
    let started = instant(item.started_at.as_ref())?;
    let completed = instant(item.completed_at.as_ref())?;
    if completed < started {
        return None;
    }
    // Rounds half up like the TypeScript mirror's `Math.round`.
    Some((completed - started + 500) / 1000)
}

/// A `now` before a stamp counts as the stamp itself, so a clock moved back never gives negative time.
pub fn state(item: &ChecklistItem, now_ms: i64) -> TimeState {
    let Some(time_box) = item.time_box.as_ref() else {
        return TimeState::None;
    };
    if item.status == ItemStatus::Complete {
        return TimeState::Done;
    }
    let Some(due) = due_at(item) else {
        return TimeState::NotStarted;
    };
    let start = box_start(item);
    if let (TimeBox::Window { .. }, Some(start)) = (time_box, start) {
        if now_ms < start {
            return TimeState::StartsIn;
        }
    }
    let effective = match (time_box, start) {
        (TimeBox::Duration { .. }, Some(start)) => now_ms.max(start),
        _ => now_ms,
    };
    if effective >= due {
        return TimeState::Overdue;
    }
    match warn_at(item) {
        Some(warn) if effective >= warn => TimeState::Warning,
        _ => TimeState::Running,
    }
}

/// The instants Refract may act on beyond a bell: the due instant and a window's start (FR-657).
/// Sorted, so a later "run automatically" arming reads the earliest first.
pub fn trigger_instants(item: &ChecklistItem) -> Vec<i64> {
    let window_start = match item.time_box.as_ref() {
        Some(TimeBox::Window { start, .. }) => parse_iso_ms(start),
        _ => None,
    };
    let mut instants: Vec<i64> = window_start.into_iter().chain(due_at(item)).collect();
    instants.sort_unstable();
    instants
}

/// UTC ISO 8601 in the format of `createdAt`.
pub fn iso(ms: i64) -> String {
    crate::ipc::format_unix_timestamp(ms.div_euclid(1000), ms.rem_euclid(1000) as u32)
}

#[cfg(test)]
#[path = "time_box.test.rs"]
mod tests;
