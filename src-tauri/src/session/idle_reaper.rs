// Idle reaper (#846, spec 145): once a minute it stops the agent of a Session that has sat settled
// and unwatched for longer than `idleStopMinutes`. The memory-pressure trigger (#512) can add a
// `Trigger` variant without a second policy.

use std::sync::Arc;
use std::time::Duration;

use super::agent::status::idle_stop::QuietBreakdown;
use super::cleanup::run::now_ms;
use super::cleanup::scheduler::run_schedule;
use super::{SessionAgent, SessionManager};
use crate::ipc::sessions_agent::try_lock_resuming;
use crate::usage::timeutil::parse_iso_ms;

pub mod focus;

/// Lets startup settle before the first look.
const FIRST_RUN_DELAY: Duration = Duration::from_secs(60);
const PERIOD: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug)]
pub enum Trigger {
    Timer,
}

/// Everything `select_idle` needs about one Session, gathered before the decision.
#[derive(Clone, Debug)]
pub struct Candidate {
    pub id: String,
    /// Idle, no approval or question pending, empty queues.
    pub quiet: bool,
    /// Open in a pane while the window is focused.
    pub watched: bool,
    pub last_activity_ms: Option<i64>,
    pub last_shown_ms: Option<i64>,
    /// Only set while the Session is open in a pane.
    pub focus_lost_ms: Option<i64>,
}

impl Candidate {
    /// The latest of the moments the user could have last cared; `None` when none is known.
    fn idle_anchor_ms(&self) -> Option<i64> {
        [
            self.last_activity_ms,
            self.last_shown_ms,
            self.focus_lost_ms,
        ]
        .into_iter()
        .flatten()
        .max()
    }
}

/// The ids to stop now, given idle limit `limit_ms`.
pub fn select_idle(
    trigger: Trigger,
    now_ms: i64,
    limit_ms: i64,
    candidates: &[Candidate],
) -> Vec<String> {
    let min_idle_ms = match trigger {
        Trigger::Timer => limit_ms,
    };
    candidates
        .iter()
        .filter(|c| c.quiet && !c.watched)
        .filter(|c| {
            c.idle_anchor_ms()
                .is_some_and(|anchor| now_ms - anchor >= min_idle_ms)
        })
        .map(|c| c.id.clone())
        .collect()
}

/// `None` is Never. Read each time, so a changed setting applies on the next tick.
async fn idle_limit_ms(manager: &SessionManager) -> Option<i64> {
    let minutes = manager.settings.lock().await.get().idle_stop_minutes?;
    Some(i64::from(minutes) * 60_000)
}

async fn candidate(manager: &SessionManager, agent: &SessionAgent) -> (Candidate, QuietBreakdown) {
    let id = agent.session_id().to_string();
    let inputs = agent.quiet_breakdown().await;
    let quiet = inputs.is_quiet();
    let registry_ms = manager
        .registry
        .lock()
        .await
        .get_session(&id)
        .and_then(|session| parse_iso_ms(&session.last_activity_at));
    // The registry stamp survives restarts; the in-memory one is fresher while the app runs.
    let last_activity_ms = registry_ms.max(agent.last_activity_ms().await);
    let focus = manager.window_focus();
    let window = focus.snapshot();
    let visible = manager.is_visible(&id);
    let candidate = Candidate {
        quiet,
        watched: visible && window.focused,
        last_activity_ms,
        last_shown_ms: focus.last_shown_ms(&id),
        focus_lost_ms: window.focus_lost_ms.filter(|_| visible),
        id,
    };
    (candidate, inputs)
}

async fn tick(manager: &SessionManager) {
    let Some(limit_ms) = idle_limit_ms(manager).await else {
        return;
    };
    let mut candidates = Vec::new();
    let mut breakdowns = Vec::new();
    for agent in manager.live_agents() {
        let (entry, breakdown) = candidate(manager, &agent).await;
        candidates.push(entry);
        breakdowns.push(breakdown);
    }
    let now = now_ms();
    let stopping = select_idle(Trigger::Timer, now, limit_ms, &candidates);
    // Diagnostic for live checks: shows which input kept a Session from being stopped, and for a
    // quiet-blocked Session which `is_quiet` input did it (`blocked_by`).
    for (c, inputs) in candidates.iter().zip(&breakdowns) {
        log::debug!(
            "idle_reaper: session={} quiet={} watched={} last_activity_ms={:?} last_shown_ms={:?} focus_lost_ms={:?} limit_ms={limit_ms} now_ms={now} decision={} {inputs}",
            c.id,
            c.quiet,
            c.watched,
            c.last_activity_ms,
            c.last_shown_ms,
            c.focus_lost_ms,
            if stopping.contains(&c.id) { "stop" } else { "keep" }
        );
    }
    for id in stopping {
        stop_if_still_idle(manager, &id).await;
    }
}

/// Takes the claim resume, archive and delete share, then asks OMP before deciding again.
async fn stop_if_still_idle(manager: &SessionManager, id: &str) {
    let Some(_claim) = try_lock_resuming(id) else {
        return;
    };
    let Some(agent) = manager.get_agent(id) else {
        return;
    };
    if !agent.settle_probe().await {
        return;
    }
    // The probe takes time: a message, a refocus or a setting change may have landed meanwhile.
    let Some(limit_ms) = idle_limit_ms(manager).await else {
        return;
    };
    let (fresh, _) = candidate(manager, &agent).await;
    if select_idle(Trigger::Timer, now_ms(), limit_ms, &[fresh]).is_empty() {
        return;
    }
    agent.mark_idle_stopped().await;
}

/// Spawns the reaper for the app's lifetime.
pub fn spawn(manager: Arc<SessionManager>) {
    tauri::async_runtime::spawn(run_schedule(
        FIRST_RUN_DELAY,
        PERIOD,
        crate::updates::is_quitting,
        move || {
            let manager = manager.clone();
            async move { tick(&manager).await }
        },
    ));
}

#[cfg(test)]
#[path = "idle_reaper.test.rs"]
mod tests;
