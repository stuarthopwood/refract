// Runtime alarm and run state, kept in the file's `timers` list beside the items. A stamp or a
// snooze is written through the store like any change but never touches `rev`, so it is not a
// developer edit and never reaches the agent's `userChanges`.

use std::sync::Arc;

use super::auto_run::{run_states, AutoRunState};
use super::model::{Checklist, ChecklistFile, ItemStatus, TimerEntry};
use super::ops::{find, ChecklistError, ErrorCode};
use super::store::{ChecklistStore, LiveSession, StoreError};
use super::time_box::{due_at, iso};

const MINUTE_MS: i64 = 60_000;

/// The entry for a step, if anything has been recorded for it.
pub fn find_entry<'a>(
    file: &'a ChecklistFile,
    checklist_id: &str,
    item_id: &str,
) -> Option<&'a TimerEntry> {
    file.timers
        .iter()
        .find(|e| e.checklist_id == checklist_id && e.item_id == item_id)
}

/// True when the entry records nothing, so it can be dropped.
pub fn is_blank(entry: &TimerEntry) -> bool {
    entry.warned_at.is_none()
        && entry.due_fired_at.is_none()
        && entry.snoozed_until.is_none()
        && entry.run_fired_at.is_none()
        && entry.run_missed_at.is_none()
}

fn entry_mut<'a>(
    file: &'a mut ChecklistFile,
    checklist_id: &str,
    item_id: &str,
) -> &'a mut TimerEntry {
    let at = match file
        .timers
        .iter()
        .position(|e| e.checklist_id == checklist_id && e.item_id == item_id)
    {
        Some(at) => at,
        None => {
            file.timers.push(TimerEntry {
                checklist_id: checklist_id.to_string(),
                item_id: item_id.to_string(),
                warned_at: None,
                due_fired_at: None,
                snoozed_until: None,
                run_fired_at: None,
                run_missed_at: None,
            });
            file.timers.len() - 1
        }
    };
    &mut file.timers[at]
}

/// Records that the warning alarm was raised (or deliberately skipped) at `now_ms`.
pub fn stamp_warned(file: &mut ChecklistFile, checklist_id: &str, item_id: &str, now_ms: i64) {
    entry_mut(file, checklist_id, item_id).warned_at = Some(iso(now_ms));
}

/// Records that the due alarm was raised (or deliberately skipped) at `now_ms`.
pub fn stamp_due_fired(file: &mut ChecklistFile, checklist_id: &str, item_id: &str, now_ms: i64) {
    entry_mut(file, checklist_id, item_id).due_fired_at = Some(iso(now_ms));
}

/// Records that the scheduled turn for the step was sent at `now_ms`.
pub fn stamp_run_fired(file: &mut ChecklistFile, checklist_id: &str, item_id: &str, now_ms: i64) {
    entry_mut(file, checklist_id, item_id).run_fired_at = Some(iso(now_ms));
}

/// Records that the scheduled run was found missed, or failed to send, at `now_ms`.
pub fn stamp_run_missed(file: &mut ChecklistFile, checklist_id: &str, item_id: &str, now_ms: i64) {
    entry_mut(file, checklist_id, item_id).run_missed_at = Some(iso(now_ms));
}

/// The send failed: the step is Missed, and a stamp that said it was sent no longer stands.
pub fn stamp_run_failed(file: &mut ChecklistFile, checklist_id: &str, item_id: &str, now_ms: i64) {
    let entry = entry_mut(file, checklist_id, item_id);
    entry.run_fired_at = None;
    entry.run_missed_at = Some(iso(now_ms));
}

/// Forgets that the run was sent or missed, so the step is armed again. Runs inside every op that
/// changes the run or its instant, and when Run now completes.
pub fn rearm_run(file: &mut ChecklistFile, checklist_id: &str, item_id: &str) {
    if let Some(entry) = file
        .timers
        .iter_mut()
        .find(|e| e.checklist_id == checklist_id && e.item_id == item_id)
    {
        entry.run_fired_at = None;
        entry.run_missed_at = None;
    }
    file.timers.retain(|e| !is_blank(e));
}

/// Puts a step's entry back exactly as `before` read it (`None` removes it), for a send that was
/// refused after Run now had already re-armed the run.
pub fn restore_entry(
    file: &mut ChecklistFile,
    checklist_id: &str,
    item_id: &str,
    before: Option<TimerEntry>,
) {
    file.timers
        .retain(|e| !(e.checklist_id == checklist_id && e.item_id == item_id));
    file.timers.extend(before);
}

/// Forgets that the warning or the due alarm was raised, so it can sound again.
pub fn rearm(
    file: &mut ChecklistFile,
    checklist_id: &str,
    item_id: &str,
    warned: bool,
    due_fired: bool,
) {
    let entry = entry_mut(file, checklist_id, item_id);
    if warned {
        entry.warned_at = None;
    }
    if due_fired {
        entry.due_fired_at = None;
    }
}

/// Saves when the alarm should sound again. `None` clears it.
pub fn set_snooze(
    file: &mut ChecklistFile,
    checklist_id: &str,
    item_id: &str,
    until_ms: Option<i64>,
) {
    let entry = entry_mut(file, checklist_id, item_id);
    entry.snoozed_until = until_ms.map(iso);
}

/// Drops entries for steps that are gone or complete and for any checklist that is not the active
/// one (archived or replaced). The store runs it inside every write, so a drop never needs a write
/// of its own.
pub fn prune(file: &mut ChecklistFile) {
    let Some(list) = file.active.as_ref() else {
        file.timers.clear();
        return;
    };
    file.timers.retain(|e| {
        e.checklist_id == list.id
            && !is_blank(e)
            && list
                .items
                .iter()
                .any(|i| i.id == e.item_id && i.status != ItemStatus::Complete)
    });
}

/// Snoozes a step for `minutes` from `now_ms`. A snooze taken after the warning never re-alerts
/// later than the due instant; one taken after the due alarm re-alerts once more. Returns the
/// instant it will sound. Leaves `rev` alone.
pub fn snooze_step(
    file: &mut ChecklistFile,
    checklist_id: &str,
    item_id: &str,
    minutes: u32,
    now_ms: i64,
) -> Result<i64, ChecklistError> {
    let Some(list) = file.active.as_ref().filter(|l| l.id == checklist_id) else {
        return Err(ChecklistError::field(
            ErrorCode::InvalidInput,
            "checklistId",
        ));
    };
    let item = &list.items[find(list, item_id)?];
    if item.status == ItemStatus::Complete {
        return Err(ChecklistError::item(ErrorCode::ItemComplete, item_id));
    }
    let mut until = now_ms + i64::from(minutes) * MINUTE_MS;
    let due_fired =
        find_entry(file, checklist_id, item_id).is_some_and(|e| e.due_fired_at.is_some());
    if let (false, Some(due)) = (due_fired, due_at(item)) {
        if due > now_ms {
            until = until.min(due);
        }
    }
    set_snooze(file, checklist_id, item_id, Some(until));
    Ok(until)
}

/// Runs `announce` with the checklist and its steps' run states after a snooze, so the panel can
/// show it. The write is detached from the caller, so a dropped call cannot leave a snooze
/// half-saved. Returns the instant it will sound.
pub async fn snooze(
    store: &Arc<ChecklistStore>,
    live: LiveSession,
    checklist_id: String,
    item_id: String,
    minutes: u32,
    now_ms: i64,
    announce: impl FnOnce(&Checklist, &[(String, AutoRunState)]) + Send + 'static,
) -> Result<i64, StoreError> {
    store
        .apply_detached_then(
            live,
            move |file| {
                let until = snooze_step(file, &checklist_id, &item_id, minutes, now_ms)?;
                let list = file.active.clone().expect("snooze_step found the list");
                let runs = run_states(&list, file, now_ms);
                Ok((until, list, runs))
            },
            move |(_, list, runs)| announce(list, runs),
        )
        .await
        .map(|(until, _, _)| until)
}

#[cfg(test)]
#[path = "timers.test.rs"]
mod tests;
