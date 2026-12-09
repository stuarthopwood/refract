// How the scheduled run is set and kept consistent. `set_auto_run` is the developer's one write;
// `reconcile` runs after every op of either engine, so an edit that makes a run impossible clears it
// and an edit that moves its instant arms it again, whichever op caused it.

use super::auto_run::run_instant;
use super::model::{
    Actor, AutoRun, AutoRunWhen, Checklist, ChecklistFile, ChecklistItem, ItemOwner, ItemStatus,
    TimeBox,
};
use super::ops::{stamp, ChecklistError, ErrorCode};
use super::time_box::iso;
use super::timers::{rearm_run, stamp_run_fired};
use crate::usage::timeutil::parse_iso_ms;

/// What an applied call did to scheduled runs, for the caller that holds the timers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Reconciled {
    /// Why a run was cleared (`owner_human`, `not_agent_completable`, `time_box_removed`,
    /// `time_box_changed`, `complete`); the first one when a call cleared several.
    pub cleared: Option<&'static str>,
    /// Steps whose run was set, changed, cleared or moved, so any stamp for the old instant goes.
    pub rearm: Vec<String>,
}

impl Reconciled {
    /// Forgets the sent and missed stamps of every step whose run moved, so an old instant can
    /// never fire for a new setting.
    pub fn rearm_timers(&self, file: &mut ChecklistFile, checklist_id: &str) {
        for id in &self.rearm {
            rearm_run(file, checklist_id, id);
        }
    }
}

/// Run now re-arms the step, then counts its run as done for the current instant. The stamp is not
/// older than that instant, so a moment still ahead does not send a second turn.
pub fn settle_run_now(file: &mut ChecklistFile, checklist_id: &str, item_id: &str, now_ms: i64) {
    rearm_run(file, checklist_id, item_id);
    let instant = file
        .active
        .as_ref()
        .and_then(|l| {
            l.items
                .iter()
                .find(|i| i.id == item_id && i.auto_run.is_some())
        })
        .map(run_instant);
    if let Some(instant) = instant {
        let at = instant.map_or(now_ms, |i| i.max(now_ms));
        stamp_run_fired(file, checklist_id, item_id, at);
    }
}

fn allowed(when: AutoRunWhen, time_box: &TimeBox) -> bool {
    match time_box {
        TimeBox::Due { .. } => matches!(when, AutoRunWhen::Due | AutoRunWhen::At),
        TimeBox::Window { .. } => true,
        TimeBox::Duration { .. } => when == AutoRunWhen::At,
    }
}

fn bad(field: &'static str) -> ChecklistError {
    ChecklistError::field(ErrorCode::InvalidInput, field)
}

/// Sets or clears the run. A moment that has passed is refused, because Refract would find it
/// missed at once; Run now is the way to start the step immediately.
pub fn set_auto_run(
    item: &mut ChecklistItem,
    auto_run: Option<&AutoRun>,
    now_ms: i64,
    rev: u64,
    actor: Actor,
) -> Result<(), ChecklistError> {
    item.auto_run = match auto_run {
        Some(run) => Some(checked_run(item, run, now_ms)?),
        None => None,
    };
    stamp(item, rev, actor);
    Ok(())
}

/// The run to store: `at` is rewritten in the canonical format of `createdAt`, as a box's instants
/// are, so stored values compare alike.
fn checked_run(
    item: &ChecklistItem,
    run: &AutoRun,
    now_ms: i64,
) -> Result<AutoRun, ChecklistError> {
    let id = &item.id;
    if item.status == ItemStatus::Complete {
        return Err(ChecklistError::item(ErrorCode::ItemComplete, id));
    }
    if item.owner == ItemOwner::Human || !item.agent_completable {
        return Err(ChecklistError::item(ErrorCode::NotAgentCompletable, id));
    }
    let Some(time_box) = item.time_box.as_ref() else {
        return Err(ChecklistError::item(ErrorCode::NoTimeBox, id));
    };
    if !allowed(run.when, time_box) {
        return Err(bad("autoRun.when"));
    }
    let at = match (run.when, run.at.as_deref()) {
        (AutoRunWhen::At, Some(text)) => {
            Some(iso(parse_iso_ms(text).ok_or_else(|| bad("autoRun.at"))?))
        }
        (AutoRunWhen::At, None) | (_, Some(_)) => return Err(bad("autoRun.at")),
        _ => None,
    };
    let run = AutoRun { when: run.when, at };
    let probe = ChecklistItem {
        auto_run: Some(run.clone()),
        ..item.clone()
    };
    if run_instant(&probe).is_some_and(|instant| instant <= now_ms) {
        return Err(ChecklistError::item(ErrorCode::MomentPassed, id));
    }
    Ok(run)
}

fn clear_reason(item: &ChecklistItem, when: AutoRunWhen) -> Option<&'static str> {
    if item.owner == ItemOwner::Human {
        Some("owner_human")
    } else if !item.agent_completable {
        Some("not_agent_completable")
    } else if item.time_box.is_none() {
        Some("time_box_removed")
    } else if item.status == ItemStatus::Complete {
        Some("complete")
    } else if item.time_box.as_ref().is_some_and(|b| !allowed(when, b)) {
        Some("time_box_changed")
    } else {
        None
    }
}

/// Compares the checklist before and after an applied call. A run that can no longer happen is
/// removed from `next`; a run that was set, changed or whose box changed is listed to re-arm.
pub fn reconcile(prev: &Checklist, next: &mut Checklist) -> Reconciled {
    let mut out = Reconciled::default();
    for item in &mut next.items {
        let Some(before) = prev.items.iter().find(|i| i.id == item.id) else {
            continue;
        };
        let mut changed = before.auto_run != item.auto_run;
        if let Some(run) = item.auto_run.as_ref() {
            changed |= before.time_box != item.time_box;
            if let Some(reason) = clear_reason(item, run.when) {
                item.auto_run = None;
                out.cleared.get_or_insert(reason);
                changed = true;
            }
        }
        if changed {
            out.rearm.push(item.id.clone());
        }
    }
    out
}

#[cfg(test)]
#[path = "auto_run_ops.test.rs"]
mod tests;
