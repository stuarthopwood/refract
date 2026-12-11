// The checklist alarm scheduler: one task for the app that raises each step's warning and due
// alarm once and starts each step's scheduled run once. What was raised or run lives in the file's
// `timers` (stamped through `timers::stamp_*`), so a restart never repeats either. The clock and
// the places alarms and runs go are traits, so the tests drive `pass` with a fake clock and never
// sleep.

use std::collections::HashSet;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use tokio::task::JoinSet;

use super::auto_run::{self, plan_run_gated, run_instant, AutoRunState, RunPlan, SendGate};
use super::model::{Checklist, ChecklistFile, ChecklistItem, ItemStatus, TimerEntry};
use super::run_sink::{dispatch, RunSink, ScheduledRun};
use super::send_claims::{HeldRun, SendGuard};
use super::store::{ChecklistStore, LiveSession};
use super::time_box::{due_at, warn_at};
use super::timers::{
    find_entry, rearm, set_snooze, stamp_due_fired, stamp_run_missed, stamp_warned,
};
use crate::usage::timeutil::parse_iso_ms;

/// Longest sleep: a clock moved back or an edit the store did not announce is noticed within it.
const MAX_SLEEP_MS: i64 = 60_000;

/// A stamp this far ahead of `now` was written by a clock that has since moved back.
const CLOCK_BACK_MS: i64 = 60_000;

/// Wall time in UTC milliseconds.
pub trait Clock: Send + Sync + 'static {
    fn now_ms(&self) -> i64;
}

/// The system clock.
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64)
    }
}

/// Which alarm sounded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlarmKind {
    Warning,
    Due,
}

/// One alarm for the shell and the panel to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RaisedAlarm {
    pub session_id: String,
    pub checklist_id: String,
    pub item_id: String,
    pub kind: AlarmKind,
    pub item_text: String,
    /// The instant the box ends, for the notification's time words.
    pub due_ms: Option<i64>,
}

/// Where alarms go and how a loaded Session id becomes a witness the store accepts.
pub trait AlarmSink: Send + Sync + 'static {
    /// `None` for a Session that is gone or being deleted; the scheduler skips it. Async because
    /// the registry that answers is behind an async lock.
    fn live(&self, session_id: &str) -> impl Future<Output = Option<LiveSession>> + Send;
    fn raise(&self, alarm: RaisedAlarm);
    /// A scheduled run was stamped: the checklist as it now reads and each scheduled step's state.
    fn runs_changed(
        &self,
        session_id: &str,
        checklist: Checklist,
        runs: Vec<(String, AutoRunState)>,
    ) -> impl Future<Output = ()> + Send;
}

/// Tells the panel where each scheduled step stands, read after a run was stamped.
pub async fn announce_runs(
    store: &ChecklistStore,
    live: &LiveSession,
    sink: &impl AlarmSink,
    now: i64,
) {
    let read = store
        .read(live, |file| {
            let list = file.active.clone()?;
            Some((list, auto_run::states(file, now)))
        })
        .await;
    if let Ok(Some((list, runs))) = read {
        sink.runs_changed(live.id(), list, runs).await;
    }
}

/// What one step needs now. Each flag is a write; `raise` is what is shown.
#[derive(Debug, Default, PartialEq, Eq)]
struct Plan {
    stamp_warned: bool,
    stamp_due: bool,
    clear_snooze: bool,
    rearm_warned: bool,
    rearm_due: bool,
    raise: Option<AlarmKind>,
    run: RunPlan,
}

impl Plan {
    fn is_empty(&self) -> bool {
        !(self.stamp_warned
            || self.stamp_due
            || self.clear_snooze
            || self.rearm_warned
            || self.rearm_due
            || matches!(self.run, RunPlan::Send | RunPlan::Miss))
    }
}

fn stamp_ms(value: Option<&String>) -> Option<i64> {
    value.and_then(|v| parse_iso_ms(v))
}

/// An alarm for `instant` was raised (or skipped) once the instant had come. A stamp older than
/// the instant belongs to an earlier time (an edit moved it) and one for an instant still ahead of
/// a clock that moved back is stale, so both leave the alarm armed.
fn is_done(stamp: Option<i64>, instant: i64, now: i64) -> bool {
    instant <= now && stamp.is_some_and(|s| s >= instant)
}

fn plan_item(
    item: &ChecklistItem,
    entry: Option<&TimerEntry>,
    now: i64,
    silent: bool,
    gate: &SendGate,
) -> Plan {
    // A Session seen for the first time had its instants pass while the app was closed: missed.
    let run = plan_run_gated(item, entry, now, silent, gate);
    if item.status == ItemStatus::Complete || item.time_box.is_none() {
        return Plan {
            run,
            ..Plan::default()
        };
    }
    let due = due_at(item);
    let warn = warn_at(item);
    let warned = entry.and_then(|e| stamp_ms(e.warned_at.as_ref()));
    let due_fired = entry.and_then(|e| stamp_ms(e.due_fired_at.as_ref()));
    let snooze = entry.and_then(|e| stamp_ms(e.snoozed_until.as_ref()));

    let warn_ripe = warn.is_some_and(|w| w <= now && !is_done(warned, w, now));
    let due_ripe = due.is_some_and(|d| d <= now && !is_done(due_fired, d, now));
    let snooze_ripe = snooze.is_some_and(|s| s <= now);
    // The clock moved back past a stamped instant: the alarm is ahead of us again.
    let ahead = |stamp: Option<i64>, instant: Option<i64>| {
        stamp.is_some_and(|s| s > now + CLOCK_BACK_MS) && instant.is_some_and(|i| i > now)
    };
    let mut plan = Plan {
        stamp_warned: warn_ripe,
        stamp_due: due_ripe,
        clear_snooze: snooze_ripe,
        rearm_warned: ahead(warned, warn),
        rearm_due: ahead(due_fired, due),
        raise: None,
        run,
    };
    let bell = item.alarm.as_ref().is_some_and(|a| a.on);
    if silent || !bell {
        return plan;
    }
    plan.raise = if due_ripe {
        Some(AlarmKind::Due)
    } else if snooze_ripe {
        Some(if due.is_some_and(|d| d <= now) {
            AlarmKind::Due
        } else {
            AlarmKind::Warning
        })
    } else if warn_ripe {
        Some(AlarmKind::Warning)
    } else {
        None
    };
    plan
}

/// The earliest instant after `now` that a step wants to be looked at again.
fn next_instant(item: &ChecklistItem, entry: Option<&TimerEntry>, now: i64) -> Option<i64> {
    if item.status == ItemStatus::Complete {
        return None;
    }
    let snooze = entry.and_then(|e| stamp_ms(e.snoozed_until.as_ref()));
    let alarms = if item.time_box.is_some() {
        [warn_at(item), due_at(item), snooze]
    } else {
        [None; 3]
    };
    alarms
        .into_iter()
        .chain([run_instant(item)])
        .flatten()
        .filter(|&at| at > now)
        .min()
}

/// What a read of one Session's file finds: whether a write is due, which runs to hold behind a
/// send that is out, and when to look again.
#[derive(Debug, Default, PartialEq, Eq)]
struct Scan {
    ripe: bool,
    hold: Vec<HeldRun>,
    next: Option<i64>,
}

fn scan(file: &ChecklistFile, now: i64, silent: bool, gate: &SendGate) -> Scan {
    let mut out = Scan::default();
    let Some(list) = file.active.as_ref() else {
        return out;
    };
    for item in &list.items {
        let entry = find_entry(file, &list.id, &item.id);
        let plan = plan_item(item, entry, now, silent, gate);
        out.ripe |= !plan.is_empty();
        if plan.run == RunPlan::Hold {
            out.hold
                .extend(run_instant(item).map(|at| (item.id.clone(), at)));
        }
        out.next = match (out.next, next_instant(item, entry, now)) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
    }
    out
}

struct Fired {
    checklist_id: String,
    item_id: String,
    kind: AlarmKind,
    item_text: String,
    due_ms: Option<i64>,
}

#[derive(Default)]
struct Fires {
    alarms: Vec<Fired>,
    sends: Vec<ScheduledRun>,
    /// A run was stamped Missed, so the panel is told even when nothing is sent.
    missed: bool,
}

/// Stamps what is due at `now` and returns the alarms and runs to start. Only stamps change, so
/// `rev` stays; a run is stamped by `dispatch` after its send, outside this write.
fn fire(file: &mut ChecklistFile, now: i64, silent: bool, gate: &SendGate) -> Fires {
    let Some(list) = file.active.as_ref() else {
        return Fires::default();
    };
    let (list_id, rev) = (list.id.clone(), list.rev);
    let plans: Vec<(Plan, &ChecklistItem)> = list
        .items
        .iter()
        .map(|item| {
            let entry = find_entry(file, &list_id, &item.id);
            (plan_item(item, entry, now, silent, gate), item)
        })
        .filter(|(plan, _)| !plan.is_empty())
        .collect();
    let mut stamps = Vec::with_capacity(plans.len());
    let mut out = Fires::default();
    for (plan, item) in plans {
        if let Some(kind) = plan.raise {
            out.alarms.push(Fired {
                checklist_id: list_id.clone(),
                item_id: item.id.clone(),
                kind,
                item_text: item.text.clone(),
                due_ms: due_at(item),
            });
        }
        if plan.run == RunPlan::Send {
            out.sends.push(ScheduledRun {
                checklist_id: list_id.clone(),
                item_id: item.id.clone(),
                rev,
                instant: run_instant(item).unwrap_or(now),
            });
        }
        stamps.push((item.id.clone(), plan));
    }
    for (item_id, plan) in stamps {
        if plan.stamp_warned {
            stamp_warned(file, &list_id, &item_id, now);
        }
        if plan.stamp_due {
            stamp_due_fired(file, &list_id, &item_id, now);
        }
        if plan.run == RunPlan::Miss {
            stamp_run_missed(file, &list_id, &item_id, now);
            out.missed = true;
        }
        if plan.rearm_warned || plan.rearm_due {
            rearm(file, &list_id, &item_id, plan.rearm_warned, plan.rearm_due);
        }
        if plan.clear_snooze {
            set_snooze(file, &list_id, &item_id, None);
        }
    }
    out
}

/// Sends one Session's ripe runs in checklist order, one at a time, then tells the panel. A send
/// is never cancelled on purpose, so a slow wake only holds this task; the claim it holds is freed
/// by `_claim` however the task ends.
async fn send_in_order<S: AlarmSink + RunSink>(
    store: Arc<ChecklistStore>,
    live: LiveSession,
    sink: Arc<S>,
    runs: Vec<ScheduledRun>,
    now: i64,
    _claim: SendGuard,
) {
    for run in &runs {
        dispatch(&store, &live, &*sink, run, now).await;
    }
    announce_runs(&store, &live, &*sink, now).await;
}

/// One look at every loaded Session: stamps what is due, raises alarms, hands each Session's runs
/// to a task in `sends` and returns the sleep. A first-seen Session is `silent`: past instants are
/// stamped without an alarm, runs Missed.
pub async fn pass<S: AlarmSink + RunSink>(
    store: &Arc<ChecklistStore>,
    clock: &dyn Clock,
    sink: &Arc<S>,
    seen: &mut HashSet<String>,
    sends: &mut JoinSet<()>,
) -> Duration {
    let now = clock.now_ms();
    let ids = store.loaded_ids().await;
    seen.retain(|id| ids.contains(id));
    let mut next: Option<i64> = None;
    for id in ids {
        let Some(live) = sink.live(&id).await else {
            continue;
        };
        let silent = !seen.contains(&id);
        let claims = store.claims();
        let busy = claims.is_busy(&id);
        let held = claims.held(&id);
        if !busy {
            // Planned below; a failed write puts them back.
            claims.clear_held(&id);
        }
        let gate = SendGate { busy, held: &held };
        let Ok(found) = store
            .read(&live, |file| scan(file, now, silent, &gate))
            .await
        else {
            continue;
        };
        claims.hold(&id, found.hold);
        next = match (next, found.next) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        if found.ripe {
            let applied = store
                .apply(&live, |file| Ok(fire(file, now, silent, &gate)))
                .await;
            // A failed write leaves the stamps unsaved; the Session stays unseen so the retry
            // is not mistaken for a late alarm.
            let Ok(fires) = applied else {
                claims.hold(&id, held);
                continue;
            };
            for f in fires.alarms {
                sink.raise(RaisedAlarm {
                    session_id: id.clone(),
                    checklist_id: f.checklist_id,
                    item_id: f.item_id,
                    kind: f.kind,
                    item_text: f.item_text,
                    due_ms: f.due_ms,
                });
            }
            // Claimed before the task starts, so a pass that runs while a send is out skips it.
            let keys: Vec<_> = fires.sends.iter().map(|run| run.key(&id)).collect();
            let guard = if keys.is_empty() {
                None
            } else {
                claims.begin(keys)
            };
            if let Some(guard) = guard {
                let task =
                    send_in_order(store.clone(), live, sink.clone(), fires.sends, now, guard);
                sends.spawn(task);
            } else {
                // A send started since this pass looked: wait for it instead of dropping the runs.
                claims.hold(
                    &id,
                    fires
                        .sends
                        .iter()
                        .map(|run| (run.item_id.clone(), run.instant)),
                );
                if fires.missed {
                    announce_runs(store, &live, &**sink, now).await;
                }
            }
        }
        seen.insert(id);
    }
    let wait = next.map_or(MAX_SLEEP_MS, |at| (at - now).clamp(1, MAX_SLEEP_MS));
    Duration::from_millis(wait as u64)
}

/// The scheduler's task: look, then sleep until the next instant, a store write or the cap.
pub async fn run(store: Arc<ChecklistStore>, clock: impl Clock, sink: impl AlarmSink + RunSink) {
    let sink = Arc::new(sink);
    let mut seen = HashSet::new();
    let mut sends = JoinSet::new();
    loop {
        let wait = pass(&store, &clock, &sink, &mut seen, &mut sends).await;
        // Dropping `sends` when this task ends aborts the sends still in flight.
        while let Some(joined) = sends.try_join_next() {
            if let Err(err) = joined {
                log::warn!("refract-tauri: a scheduled send task failed: {err}");
            }
        }
        tokio::select! {
            _ = store.changed().notified() => {}
            _ = tokio::time::sleep(wait) => {}
        }
    }
}

#[cfg(test)]
#[path = "alarms.test.rs"]
mod tests;
