// Goal state for the composer pill. omp owns the goal; Refract only mirrors what omp reports in
// `get_state.goal` and `goal_updated` frames, so the pill never claims a state omp did not send (#1865).

use serde_json::{json, Value};

use super::agent::SessionAgent;

/// The last claim sent to the renderer, so an unchanged report is not re-emitted.
#[derive(Default)]
pub struct State {
    last: Option<Value>,
}

impl State {
    /// Records `goal` and says whether it differs from what the renderer already holds.
    fn changed(&mut self, goal: &Value) -> bool {
        if self.last.as_ref() == Some(goal) {
            return false;
        }
        self.last = Some(goal.clone());
        true
    }
}

/// The renderer's `GoalView`, or `Null` for "no goal"; `None` when the value says nothing about a goal.
/// Takes omp's inner goal object, whose `status` is `active`, `paused` or `complete`.
fn view_from_goal(goal: &Value) -> Option<Value> {
    if goal.is_null() {
        return Some(Value::Null);
    }
    let status = goal.get("status").and_then(Value::as_str)?;
    let objective = goal.get("objective").and_then(Value::as_str)?;
    Some(json!({
        "status": status,
        "objective": objective,
        "tokensUsed": goal.get("tokensUsed").and_then(Value::as_u64).unwrap_or(0),
        "tokenBudget": goal.get("tokenBudget").and_then(Value::as_u64),
    }))
}

/// Reads `get_state.goal`, which is `null` with no goal and otherwise `{ enabled, mode, goal: {..} }`.
/// An absent field is no claim, so an older omp never clears a goal it did not mention.
pub(super) fn state_from_value(state_goal: Option<&Value>) -> Option<Value> {
    let wrapper = state_goal?;
    if wrapper.is_null() {
        return Some(Value::Null);
    }
    view_from_goal(wrapper.get("goal")?)
}

/// A `goal_updated` frame carries the inner goal object as `goal`.
fn state_from_frame(frame_type: &str, frame: &Value) -> Option<Value> {
    if frame_type != "goal_updated" {
        return None;
    }
    view_from_goal(frame.get("goal")?)
}

async fn emit_if_changed(agent: &SessionAgent, goal: Value) {
    if agent.with_goal_state(|state| state.changed(&goal)).await {
        agent.events().emit_goal_update(agent.session_id(), &goal);
    }
}

pub(super) async fn on_frame(agent: &SessionAgent, frame_type: &str, frame: &Value) {
    if let Some(goal) = state_from_frame(frame_type, frame) {
        emit_if_changed(agent, goal).await;
    }
}

/// Re-reads the goal from a `get_state` response.
pub(super) async fn on_sync_from_state(agent: &SessionAgent, state: &Value) {
    if let Some(goal) = state_from_value(state.get("goal")) {
        emit_if_changed(agent, goal).await;
    }
}

/// A goal is not carried across a restart, so a fresh process starts with none.
pub(super) async fn on_launch(agent: &SessionAgent) {
    agent.with_goal_state(|state| state.last = None).await;
    emit_if_changed(agent, Value::Null).await;
}

/// The claim the renderer last received, so tests can follow what the pill would show.
#[cfg(test)]
pub(super) async fn last_for_test(agent: &SessionAgent) -> Option<Value> {
    agent.with_goal_state(|state| state.last.clone()).await
}

#[cfg(test)]
#[path = "goal.test.rs"]
mod tests;
