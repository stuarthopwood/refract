// Goal and Prewalk emitters (#1865); split from `events.rs` to hold the line cap.

use serde_json::Value;

use super::{EventSink, GOAL_UPDATE, PREWALK_FAILED, PREWALK_UPDATE};

/// Every Goal and Prewalk event, so tests can assert what the renderer would have received. Keyed by
/// Session id, which each test makes unique, because the sink has no app handle to listen on.
#[cfg(test)]
pub(super) static SENT: std::sync::Mutex<Vec<(String, String, Value)>> =
    std::sync::Mutex::new(Vec::new());

/// The `(event, payload)` pairs sent for `session_id`, oldest first.
#[cfg(test)]
pub(crate) fn sent_for_test(session_id: &str) -> Vec<(String, Value)> {
    SENT.lock()
        .unwrap()
        .iter()
        .filter(|(id, _, _)| id == session_id)
        .map(|(_, event, payload)| (event.clone(), payload.clone()))
        .collect()
}

/// The payloads of `event` sent for `session_id`, oldest first.
#[cfg(test)]
pub(crate) fn payloads_for_test(session_id: &str, event: &str) -> Vec<Value> {
    sent_for_test(session_id)
        .into_iter()
        .filter(|(name, _)| name == event)
        .map(|(_, payload)| payload)
        .collect()
}

impl EventSink {
    fn send_recorded(&self, session_id: &str, event: &str, payload: Value) {
        #[cfg(test)]
        SENT.lock()
            .unwrap()
            .push((session_id.to_string(), event.to_string(), payload.clone()));
        #[cfg(not(test))]
        let _ = session_id;
        self.send(event, payload);
    }

    /// `goal:update`: omp's goal as `{ status, objective, tokensUsed, tokenBudget }`, or `null` for none.
    pub fn emit_goal_update(&self, session_id: &str, goal: &Value) {
        self.send_recorded(
            session_id,
            GOAL_UPDATE,
            serde_json::json!({ "sessionId": session_id, "goal": goal }),
        );
    }

    /// `prewalk:update`: `armed`, `off` or `unknown`, only ever from OMP's own prewalk replies.
    pub fn emit_prewalk_update(&self, session_id: &str, state: &str) {
        self.send_recorded(
            session_id,
            PREWALK_UPDATE,
            serde_json::json!({ "sessionId": session_id, "state": state }),
        );
    }

    /// `prewalk:failed`: omp's own reply text when a `/prewalk` did not arm or disarm.
    pub fn emit_prewalk_failed(&self, session_id: &str, message: &str) {
        self.send_recorded(
            session_id,
            PREWALK_FAILED,
            serde_json::json!({ "sessionId": session_id, "message": message }),
        );
    }
}
