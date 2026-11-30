// Idle stop (#846): the settle probe the reaper runs before stopping, and the marker it leaves.

use serde_json::{json, Map, Value};

use super::super::{SessionAgent, SessionStatus};

/// The `stopReason` an idle stop records; a passive open starts the agent again.
pub(in crate::session) const REASON: &str = "idle-timeout";
/// `get_state` is cheap, so a slow answer means the agent is busy.
const SETTLE_PROBE_TIMEOUT_MS: u64 = 3_000;

#[derive(Default)]
pub(in crate::session::agent) struct State {
    // True from the start of an idle stop until its marker is written.
    stopping: bool,
    stopped_at: Option<String>,
}

impl State {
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

impl SessionAgent {
    /// True only when OMP reports `isSettled`; any error, timeout or other answer is "not settled".
    // Unused until the idle reaper calls it (#846).
    #[allow(dead_code)]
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
    /// Returns false, writing nothing, when a start raced in (it clears `stop_requested`) or a
    /// stop record already exists, so the first recorded reason wins.
    // Unused until the idle reaper calls it (#846).
    #[allow(dead_code)]
    pub(in crate::session) async fn mark_idle_stopped(&self) -> bool {
        self.state.lock().await.idle_stop.stopping = true;
        self.shutdown().await;
        {
            let mut state = self.state.lock().await;
            state.idle_stop.stopping = false;
            if !state.stop_requested || state.status == SessionStatus::Stopped {
                return false;
            }
            self.write_status(&mut state, SessionStatus::Stopped, Some(REASON), None);
            state.idle_stop.stopped_at = Some(crate::ipc::now_iso8601());
        }
        self.emit_status().await;
        true
    }
}
