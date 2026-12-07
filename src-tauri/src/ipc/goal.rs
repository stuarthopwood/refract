// Argument-parsing wrapper over `SessionAgent::goal_request` (#1865). Replies carry only omp's `data`;
// the pill follows the `goal:update` event, never this return value.

use std::sync::Arc;

use serde_json::Value;

use crate::session::SessionAgent;

use super::{invalid_argument, not_found, AppState, Dispatcher, HandlerFuture, IpcError};

pub fn register(d: &mut Dispatcher) {
    d.register("goal.create", goal_create);
    d.register("goal.pause", goal_pause);
    d.register("goal.resume", goal_resume);
    d.register("goal.drop", goal_drop);
}

/// The Session's agent, or the argument or lookup error the renderer should see.
async fn agent_for(
    state: &AppState,
    args: &[Value],
    channel: &str,
) -> Result<Arc<SessionAgent>, IpcError> {
    let Some(session_id) = args.first().and_then(Value::as_str) else {
        return Err(invalid_argument(format!(
            "{channel} expects (sessionId) as a string"
        )));
    };
    if state
        .registry
        .lock()
        .await
        .get_session(session_id)
        .is_none()
    {
        return Err(not_found(format!("Session not found: {session_id}")));
    }
    Ok(state.session_manager.get_or_create_agent(session_id))
}

/// Starts a goal: `(sessionId, objective, tokenBudget?)`. A budget must be a positive whole number.
pub fn goal_create(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let agent = agent_for(&state, &args, "goal.create").await?;
        let Some(objective) = args.get(1).and_then(Value::as_str) else {
            return Err(invalid_argument(
                "goal.create expects (sessionId, objective, tokenBudget?) with a string objective",
            ));
        };
        check_objective_size("goal.create", objective)?;
        let budget = match args.get(2) {
            None | Some(Value::Null) => None,
            Some(value) => match value.as_u64().filter(|budget| *budget > 0) {
                Some(budget) => Some(budget),
                None => {
                    return Err(invalid_argument(
                        "goal.create tokenBudget must be a positive whole number",
                    ))
                }
            },
        };
        run(&agent, "create", Some(objective), budget).await
    })
}

pub fn goal_pause(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let agent = agent_for(&state, &args, "goal.pause").await?;
        run(&agent, "pause", None, None).await
    })
}

pub fn goal_resume(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let agent = agent_for(&state, &args, "goal.resume").await?;
        run(&agent, "resume", None, None).await
    })
}

pub fn goal_drop(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let agent = agent_for(&state, &args, "goal.drop").await?;
        run(&agent, "drop", None, None).await
    })
}

/// An objective is a statement of intent, not a document, so a stray paste cannot become the goal.
const MAX_OBJECTIVE_BYTES: usize = 8 * 1024;

fn check_objective_size(what: &str, objective: &str) -> Result<(), IpcError> {
    if objective.trim().len() > MAX_OBJECTIVE_BYTES {
        return Err(invalid_argument(format!(
            "{what} objective is longer than {} KB",
            MAX_OBJECTIVE_BYTES / 1024
        )));
    }
    Ok(())
}

async fn run(
    agent: &SessionAgent,
    op: &str,
    objective: Option<&str>,
    budget: Option<u64>,
) -> Result<Value, IpcError> {
    agent
        .goal_request(op, objective, budget)
        .await
        .map_err(|err| IpcError::new(err.code, err.message))
}

/// `/goal <objective>` typed in the composer. Bare `/goal` says what to add rather than starting a blank goal.
pub async fn send_goal_text(agent: &SessionAgent, objective: &str) -> Result<Value, IpcError> {
    if objective.trim().is_empty() {
        return Err(invalid_argument(
            "/goal needs an objective. Try /goal followed by what the goal should achieve.",
        ));
    }
    check_objective_size("/goal", objective)?;
    run(agent, "create", Some(objective), None).await?;
    Ok(serde_json::json!({ "queued": false }))
}

#[cfg(test)]
#[path = "goal.test.rs"]
mod tests;
