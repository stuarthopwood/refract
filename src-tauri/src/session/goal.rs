// Goal state for the composer pill. omp owns the goal; Refract only mirrors what omp reports in
// `get_state.goal` and `goal_updated` frames, so the pill never claims a state omp did not send (#1865).

use serde_json::{json, Value};

use super::agent::SessionAgent;

/// The last claim sent to the renderer, so an unchanged report is not re-emitted.
#[derive(Default)]
pub struct State {
    last: Option<Value>,
    /// Counts applied `goal_updated` frames, so a slower `get_state` re-read can tell it is stale.
    frames: u64,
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

/// Emits while the state lock is held, so a frame and a re-read cannot reach the renderer in the
/// opposite order to the one they updated `last` in. `only_if_frames` drops a claim that a newer
/// `goal_updated` frame has overtaken.
async fn publish(agent: &SessionAgent, goal: Value, only_if_frames: Option<u64>) {
    agent
        .with_goal_state(|state| {
            if only_if_frames.is_some_and(|seen| seen != state.frames) {
                return;
            }
            if state.changed(&goal) {
                agent.events().emit_goal_update(agent.session_id(), &goal);
            }
        })
        .await;
}

pub(super) async fn on_frame(agent: &SessionAgent, frame_type: &str, frame: &Value) {
    let Some(goal) = state_from_frame(frame_type, frame) else {
        return;
    };
    agent
        .with_goal_state(|state| {
            state.frames += 1;
            if state.changed(&goal) {
                agent.events().emit_goal_update(agent.session_id(), &goal);
            }
        })
        .await;
}

/// Re-reads the goal from a `get_state` response that launch or a settle already holds.
pub(super) async fn on_sync_from_state(agent: &SessionAgent, state: &Value) {
    if let Some(goal) = state_from_value(state.get("goal")) {
        publish(agent, goal, None).await;
    }
}

/// How many `goal_updated` frames have been applied; read before a `get_state` request goes out.
pub(super) async fn frames_seen(agent: &SessionAgent) -> u64 {
    agent.with_goal_state(|state| state.frames).await
}

/// Applies the `get_state` that `goal_request` asked for after `frames_before`, unless a
/// `goal_updated` frame arrived since: that frame is newer than the response omp built earlier.
pub(super) async fn on_reread(agent: &SessionAgent, state: &Value, frames_before: u64) {
    if let Some(goal) = state_from_value(state.get("goal")) {
        publish(agent, goal, Some(frames_before)).await;
    }
}

/// A goal is not carried across a restart, so the next report from the new process is always sent
/// and replaces any pill the renderer still holds from the old one. Nothing is emitted here:
/// launch re-reads `get_state` straight afterwards, which says whether omp holds a goal.
pub(super) async fn on_launch(agent: &SessionAgent) {
    agent.with_goal_state(|state| state.last = None).await;
}

/// What a new Conversation keeps of the goal: omp clears it on `new_session`, so Refract re-creates it.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Carried {
    pub objective: String,
    pub token_budget: Option<u64>,
    pub paused: bool,
}

/// Reads the last claim sent to the renderer; a completed or absent goal is not carried.
fn carried_from_view(view: &Value) -> Option<Carried> {
    let paused = match view.get("status").and_then(Value::as_str)? {
        "active" => false,
        "paused" => true,
        _ => return None,
    };
    Some(Carried {
        objective: view.get("objective").and_then(Value::as_str)?.to_string(),
        token_budget: view.get("tokenBudget").and_then(Value::as_u64),
        paused,
    })
}

/// Call before anything that stops the process: the next launch clears the last-seen copy.
pub(super) async fn carried(agent: &SessionAgent) -> Option<Carried> {
    agent
        .with_goal_state(|state| state.last.as_ref().and_then(carried_from_view))
        .await
}

/// The claim the renderer last received, so tests can follow what the pill would show.
#[cfg(test)]
pub(super) async fn last_for_test(agent: &SessionAgent) -> Option<Value> {
    agent.with_goal_state(|state| state.last.clone()).await
}

#[cfg(test)]
#[path = "goal.test.rs"]
mod tests;
