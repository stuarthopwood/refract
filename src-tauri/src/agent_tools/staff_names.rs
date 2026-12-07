// `refract_staff_names`: reserves unique persona names for the Project of the calling Session, so
// the agent can use them as `task` names before it spawns (spec 2671). The tool stays registered
// with personas off and then answers with no names.

use std::sync::Arc;

use serde_json::{json, Value};

use super::router::ToolError;
use super::sessions::NOT_FOUND;
use super::staff_names_schema::parse;
use crate::personas::registry::{PersonaRegistry, Spec};
use crate::personas::Tone;
use crate::session::agent::SessionAgent;
use crate::session::manager_personas::project_key;

const OFF_MESSAGE: &str = "Agent personas are off, so no names are reserved. Name your tasks as \
you did before.";

/// The tool's answer: `count` names reserved in `tone`, or the personas-off reply.
fn answer(
    personas_on: bool,
    tone: Tone,
    registry: &mut PersonaRegistry,
    project: &str,
    count: usize,
    specs: &[Spec],
) -> Value {
    if !personas_on {
        return json!({ "personas": false, "names": [], "message": OFF_MESSAGE });
    }
    let names = registry.reserve(project, count, tone, specs);
    json!({ "personas": true, "tone": tone.as_str(), "names": names })
}

pub(super) async fn staff_names(
    agent: &Arc<SessionAgent>,
    args: &Value,
) -> Result<Value, ToolError> {
    let (count, specs) = parse(args)?;
    let manager = agent
        .tool_manager()
        .ok_or_else(|| ToolError::new("session_gone", "the app is shutting down"))?;
    let settings = manager.settings.lock().await.get().agent_personas;
    let project = if settings.enabled {
        let registry = manager.registry.lock().await;
        let session = registry
            .get_session(agent.tool_session_id())
            .ok_or_else(|| ToolError::new(NOT_FOUND, "this Session is no longer registered"))?;
        project_key(session).to_string()
    } else {
        String::new()
    };
    let mut registry = manager.personas();
    Ok(answer(
        settings.enabled,
        settings.tone,
        &mut registry,
        &project,
        count,
        &specs,
    ))
}

#[cfg(test)]
#[path = "staff_names.test.rs"]
mod tests;
