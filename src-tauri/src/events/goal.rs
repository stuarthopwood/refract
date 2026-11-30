// Goal and Prewalk emitters (#1865); split from `events.rs` to hold the line cap.

use serde_json::Value;

use super::{EventSink, GOAL_UPDATE, PREWALK_FAILED};

impl EventSink {
    /// `goal:update`: omp's goal as `{ status, objective, tokensUsed, tokenBudget }`, or `null` for none.
    pub fn emit_goal_update(&self, session_id: &str, goal: &Value) {
        self.send(
            GOAL_UPDATE,
            serde_json::json!({ "sessionId": session_id, "goal": goal }),
        );
    }

    /// `prewalk:failed`: omp's own reply text when a `/prewalk` did not arm or disarm.
    pub fn emit_prewalk_failed(&self, session_id: &str, message: &str) {
        self.send(
            PREWALK_FAILED,
            serde_json::json!({ "sessionId": session_id, "message": message }),
        );
    }
}
