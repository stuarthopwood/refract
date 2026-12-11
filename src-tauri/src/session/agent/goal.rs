// Goal commands from the composer pill (#1865). omp owns the goal: these forward one request and hand
// omp's own refusal text back, and the pill only ever reads the state omp reports afterwards.

use serde_json::{json, Value};

use crate::session::{goal, working_mode};

use super::{AgentError, SessionAgent, DEFAULT_REQUEST_TIMEOUT_MS};

/// Why Goal is unavailable in Plan mode; the renderer's disabled item carries the same words.
pub const PLAN_REFUSAL: &str =
    "Goal is not available in Plan mode. Switch to Interactive to use it.";

/// The wire command for `op`, or `None` for an op Refract never sends. `create` needs a non-blank objective.
fn request_json(op: &str, objective: Option<&str>, token_budget: Option<u64>) -> Option<Value> {
    match op {
        "create" => {
            let objective = objective?.trim();
            if objective.is_empty() {
                return None;
            }
            let mut cmd = json!({ "type": "goal", "op": "create", "objective": objective });
            if let Some(budget) = token_budget {
                cmd["token_budget"] = json!(budget);
            }
            Some(cmd)
        }
        "pause" | "resume" | "drop" => Some(json!({ "type": "goal", "op": op })),
        _ => None,
    }
}

/// Goal is disabled in Plan mode as a Refract rule: its autonomous turns are what Plan exists to stop
/// (omp's own plan-mode guard never runs under rpc-ui), so Refract says so before any round trip.
fn refused_in_plan(op: &str) -> bool {
    matches!(op, "create" | "resume")
}

impl SessionAgent {
    /// Sends `{type:"goal", op}` to omp. A `success:false` reply becomes an error carrying omp's text.
    /// Refract keeps no goal state of its own, so a success re-reads `get_state` rather than assuming the
    /// outcome (`goal_updated` may or may not have fired for this op).
    pub async fn goal_request(
        &self,
        op: &str,
        objective: Option<&str>,
        token_budget: Option<u64>,
    ) -> Result<Value, AgentError> {
        let cmd = request_json(op, objective, token_budget).ok_or_else(|| {
            AgentError::new(
                "invalid-argument",
                format!("goal {op} needs a known op and, for create, a non-empty objective"),
            )
        })?;
        if refused_in_plan(op) && working_mode::is_plan(self).await {
            return Err(AgentError::new("disabled", PLAN_REFUSAL));
        }
        let proc = self.state.lock().await.process.clone().ok_or_else(|| {
            AgentError::new(
                "agent-not-running",
                format!(
                    "SessionAgent {}: goal {op} needs a running Session",
                    self.session_id
                ),
            )
        })?;
        let res = proc
            .request(cmd, DEFAULT_REQUEST_TIMEOUT_MS)
            .await
            .map_err(|err| AgentError::new("prompt-failed", err.to_string()))?;
        if res.get("success").and_then(Value::as_bool) != Some(true) {
            let text = res
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("omp refused the goal request");
            return Err(AgentError::new("prompt-failed", text));
        }
        // Read before the request so a `goal_updated` frame landing while omp answers is seen as newer.
        let frames_before = goal::frames_seen(self).await;
        if let Ok(state) = proc
            .request(json!({ "type": "get_state" }), DEFAULT_REQUEST_TIMEOUT_MS)
            .await
        {
            if let Some(data) = state.get("data") {
                goal::on_reread(self, data, frames_before).await;
            }
        }
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    /// Puts a goal back in the Conversation that just started. A refusal (Plan mode, omp's own text) is
    /// logged and never fails the handoff that asked for it.
    pub(super) async fn restore_goal(&self, carried: goal::Carried) {
        let created = self
            .goal_request("create", Some(&carried.objective), carried.token_budget)
            .await;
        if let Err(err) = created {
            log::warn!("handoff: the goal was not carried over: {}", err.message);
            return;
        }
        if carried.paused {
            if let Err(err) = self.goal_request("pause", None, None).await {
                log::warn!(
                    "handoff: the carried goal was not paused again: {}",
                    err.message
                );
            }
        }
    }
}

#[cfg(test)]
#[path = "goal.test.rs"]
mod tests;
