// Idle stop (#846): the settle probe the reaper runs before stopping, and the marker it leaves.

use std::fmt;
use std::sync::Arc;

use serde_json::{json, Map, Value};
use tokio::sync::Notify;

use super::super::{pause, AgentError, AgentState, SessionAgent, SessionStatus};

/// The `stopReason` an idle stop records; a passive open starts the agent again.
pub(crate) const REASON: &str = "idle-timeout";
/// `get_state` is cheap, so a slow answer means the agent is busy.
const SETTLE_PROBE_TIMEOUT_MS: u64 = 3_000;
/// A prompt reaches OMP before the status frame that shows it, so for this long a sent prompt keeps
/// the Session from counting as quiet.
const SEND_GRACE_MS: i64 = 10_000;

#[derive(Default)]
pub(in crate::session::agent) struct State {
    // True from the start of an idle stop until its marker is written.
    stopping: bool,
    // Woken when an idle stop ends, so a send that met it can go on.
    finished: Arc<Notify>,
    stopped_at: Option<String>,
    // Last status change, in memory only: the reaper's activity anchor needs no disk write per frame.
    last_activity_ms: Option<i64>,
    last_send_ms: Option<i64>,
}

impl State {
    pub(in crate::session::agent) fn touch(&mut self) {
        self.last_activity_ms = Some(crate::session::cleanup::run::now_ms());
    }

    /// A prompt is on its way to OMP, so the status has not caught up with it yet.
    pub(in crate::session::agent) fn note_send(&mut self) {
        let now = crate::session::cleanup::run::now_ms();
        self.last_send_ms = Some(now);
        self.last_activity_ms = Some(now);
    }

    fn sent_recently(&self) -> bool {
        self.sent_recently_at(crate::session::cleanup::run::now_ms())
    }

    // Takes the clock so the grace expiry can be tested without waiting.
    fn sent_recently_at(&self, now_ms: i64) -> bool {
        self.last_send_ms
            .is_some_and(|at| now_ms - at < SEND_GRACE_MS)
    }

    /// `stoppedAt` rides along only with the reason it belongs to.
    pub(in crate::session::agent) fn insert_wire(
        &self,
        obj: &mut Map<String, Value>,
        stop_reason: Option<&str>,
    ) {
        if let (Some(at), Some(REASON)) = (&self.stopped_at, stop_reason) {
            obj.insert("stoppedAt".to_string(), Value::String(at.clone()));
        }
    }

    /// Whether an idle stop owns the status, so a late exit event must not rewrite it.
    pub(in crate::session::agent) fn owns_status(&self, stop_reason: Option<&str>) -> bool {
        self.stopping || stop_reason == Some(REASON)
    }
}

/// The value of each input to the quiet test; `blockers` names those that veto an idle stop.
#[derive(Clone, Debug)]
pub(in crate::session) struct QuietBreakdown {
    status: SessionStatus,
    stop_requested: bool,
    stopping: bool,
    sent_recently: bool,
    pause: Option<&'static str>,
    pending: usize,
    queued_follow_up: usize,
    queued_steering: usize,
    queued_handoff: bool,
    running_subagent: bool,
    running_side_chat: bool,
}

impl QuietBreakdown {
    // The only place the rule lives: each input paired with whether it vetoes an idle stop.
    fn inputs(&self) -> [(&'static str, bool); 11] {
        [
            ("not-idle", self.status != SessionStatus::Idle),
            ("stop-requested", self.stop_requested),
            ("stopping", self.stopping),
            ("sent-recently", self.sent_recently),
            ("paused", self.pause.is_some()),
            ("pending", self.pending > 0),
            ("queued-follow-up", self.queued_follow_up > 0),
            ("queued-steering", self.queued_steering > 0),
            ("queued-handoff", self.queued_handoff),
            ("running-subagent", self.running_subagent),
            ("running-side-chat", self.running_side_chat),
        ]
    }

    pub(in crate::session) fn is_quiet(&self) -> bool {
        !self.inputs().iter().any(|(_, blocks)| *blocks)
    }

    /// The names of the inputs that veto the stop; empty when quiet.
    pub(in crate::session) fn blockers(&self) -> impl Iterator<Item = &'static str> {
        self.inputs()
            .into_iter()
            .filter_map(|(name, blocks)| blocks.then_some(name))
    }
}

impl fmt::Display for QuietBreakdown {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "status={:?} stop_requested={} stopping={} sent_recently={} pause={:?} pending={} queued_follow_up={} queued_steering={} queued_handoff={} running_subagent={} running_side_chat={} blocked_by=",
            self.status,
            self.stop_requested,
            self.stopping,
            self.sent_recently,
            self.pause,
            self.pending,
            self.queued_follow_up,
            self.queued_steering,
            self.queued_handoff,
            self.running_subagent,
            self.running_side_chat,
        )?;
        let mut first = true;
        for name in self.blockers() {
            if !first {
                f.write_str(",")?;
            }
            f.write_str(name)?;
            first = false;
        }
        if first {
            f.write_str("none")?;
        }
        Ok(())
    }
}

impl SessionAgent {
    /// When the status last changed since this app started.
    pub(in crate::session) async fn last_activity_ms(&self) -> Option<i64> {
        self.state.lock().await.idle_stop.last_activity_ms
    }

    /// Every input of the quiet test, read from one locked state. `quiet_locked` is derived from it,
    /// so the reaper's diagnostic cannot disagree with the stop decision. Side chat and subagents
    /// count once OMP has reported them; before that `settle_probe`'s `isSettled` is the guard.
    fn quiet_breakdown_locked(state: &AgentState) -> QuietBreakdown {
        QuietBreakdown {
            status: state.status,
            stop_requested: state.stop_requested,
            stopping: state.idle_stop.stopping,
            sent_recently: state.idle_stop.sent_recently(),
            pause: pause::wire_value(state),
            pending: state.pending.len(),
            queued_follow_up: state.queue_follow_up.len(),
            queued_steering: state.queue_steering.len(),
            queued_handoff: state.queued_handoff.is_some(),
            running_subagent: state.subagents.has_running(),
            running_side_chat: state.side_chat.has_running(),
        }
    }

    /// The quiet test, run by the caller under the state lock so the answer and the write that follows
    /// it cannot be split by a message.
    fn quiet_locked(state: &AgentState) -> bool {
        Self::quiet_breakdown_locked(state).is_quiet()
    }

    /// The inputs `is_quiet` reads, for the reaper's per-tick diagnostic.
    pub(in crate::session) async fn quiet_breakdown(&self) -> QuietBreakdown {
        self.ensure_pause_loaded().await;
        Self::quiet_breakdown_locked(&*self.state.lock().await)
    }

    /// Whether nothing is in flight: idle, no approval or question pending, empty queues, not paused,
    /// no handoff, no running subagent or side question.
    pub(in crate::session) async fn is_quiet(&self) -> bool {
        self.ensure_pause_loaded().await;
        Self::quiet_locked(&*self.state.lock().await)
    }

    /// Re-checks quiet and claims the stop in one lock section; false means something arrived first.
    async fn begin_idle_stop(&self) -> bool {
        self.ensure_pause_loaded().await;
        let mut state = self.state.lock().await;
        if !Self::quiet_locked(&state) {
            return false;
        }
        state.idle_stop.stopping = true;
        state.stop_requested = true;
        true
    }

    /// A checklist send starts a Session that is stopped with no process and was never run (`not-started`
    /// or no reason), by the same allow-list a passive open uses. Only checklist sends call this:
    /// a bare chat send to such a Session still fails, as the renderer opens it explicitly first.
    /// An idle-stopped agent is left to `wake_after_idle_stop`; any other stop reason, an archived
    /// Session and a crashed one stay refused (the send then fails as no live agent).
    pub(in crate::session::agent) async fn start_unstarted_for_checklist_send(
        &self,
    ) -> Result<(), AgentError> {
        let reason = {
            let state = self.state.lock().await;
            let unstarted = state.process.is_none()
                && state.status == SessionStatus::Stopped
                && matches!(state.stop_reason, None | Some("not-started"));
            if !unstarted {
                return Ok(());
            }
            state.stop_reason
        };
        let archived = self
            .registry
            .lock()
            .await
            .get_session(&self.session_id)
            .is_none_or(|session| session.archived_at.is_some());
        if archived {
            return Ok(());
        }
        let terminated_unexpectedly = self.resolve_termination().await.terminated_unexpectedly;
        if crate::ipc::sessions_agent::can_auto_start(reason, terminated_unexpectedly) {
            self.start().await?;
        }
        Ok(())
    }

    /// Whether a checklist send would be refused for a stop already on record, so the caller can
    /// refuse it before any item write. A running agent is never refused. A stopped one is when its
    /// worktree is gone (labelled here, as a passive open does: the Session record holds no stop
    /// reason, so the worktree and the transcript are the only persisted evidence), its reason is
    /// `worktree-missing`, `start-failed` or `agent-exited`, it crashed, or it is archived.
    pub(crate) async fn checklist_send_refused(&self) -> bool {
        self.mark_worktree_missing_if_invalid().await;
        let reason = {
            let state = self.state.lock().await;
            if state.process.is_some() || state.status != SessionStatus::Stopped {
                return false;
            }
            state.stop_reason
        };
        if reason == Some("worktree-missing") {
            return true;
        }
        let archived = self
            .registry
            .lock()
            .await
            .get_session(&self.session_id)
            .is_none_or(|session| session.archived_at.is_some());
        archived
            || !crate::ipc::sessions_agent::can_auto_start(
                reason,
                self.resolve_termination().await.terminated_unexpectedly,
            )
    }

    /// A send that meets an idle stop waits for it to end, then starts the agent again, rather than
    /// writing to the closing process. An agent an idle stop already ended (no process, stopped for
    /// `idle-timeout`) starts again too: a send to it must not fail only because the reaper ran first.
    pub(in crate::session::agent) async fn wake_after_idle_stop(&self) -> Result<(), AgentError> {
        let finished = {
            let state = self.state.lock().await;
            state
                .idle_stop
                .stopping
                .then(|| state.idle_stop.finished.clone())
        };
        if let Some(finished) = finished {
            loop {
                // Created before the check, so an end between the check and the wait is not missed.
                let ended = finished.notified();
                if !self.state.lock().await.idle_stop.stopping {
                    break;
                }
                ended.await;
            }
        }
        let stopped_while_idle = {
            let state = self.state.lock().await;
            state.process.is_none()
                && state.status == SessionStatus::Stopped
                && state.stop_reason == Some(REASON)
        };
        if stopped_while_idle {
            self.start().await?;
        }
        Ok(())
    }

    /// True only when OMP reports `isSettled`; any error, timeout or other answer is "not settled".
    pub(in crate::session) async fn settle_probe(&self) -> bool {
        let Ok(res) = self
            .request_rpc(json!({ "type": "get_state" }), SETTLE_PROBE_TIMEOUT_MS)
            .await
        else {
            return false;
        };
        res.get("success").and_then(Value::as_bool) == Some(true)
            && res.pointer("/data/isSettled").and_then(Value::as_bool) == Some(true)
    }

    /// Stops the agent gracefully, then records `idle-timeout` and `stoppedAt` and emits the status.
    /// Returns false, writing nothing, when something arrived since the reaper decided, when a
    /// start raced in (it clears `stop_requested`) or when a stop record already exists, so the
    /// first recorded reason wins.
    pub(in crate::session) async fn mark_idle_stopped(&self) -> bool {
        if !self.begin_idle_stop().await {
            return false;
        }
        self.shutdown().await;
        let (marked, finished) = {
            let mut state = self.state.lock().await;
            state.idle_stop.stopping = false;
            let marked = state.stop_requested && state.status != SessionStatus::Stopped;
            if marked {
                self.write_status(&mut state, SessionStatus::Stopped, Some(REASON), None);
                state.idle_stop.stopped_at = Some(crate::ipc::now_iso8601());
            }
            (marked, state.idle_stop.finished.clone())
        };
        finished.notify_waiters();
        if marked {
            self.emit_status().await;
        }
        marked
    }
}

#[cfg(test)]
#[path = "idle_stop.test.rs"]
mod tests;

#[cfg(test)]
#[path = "idle_stop_rpc.test.rs"]
mod rpc_tests;
