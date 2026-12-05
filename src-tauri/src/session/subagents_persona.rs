// The persona each started subagent shows, and the registry name it holds until it ends. A name
// Refract reserved is claimed by its `taskName`; an agent that arrived with an OMP fallback name
// gets one for display only; a name the agent chose is left alone.

use serde_json::Value;

use crate::personas::fallback::assign_display_persona;
use crate::personas::registry::{PersonaRegistry, Spec};
use crate::personas::{Persona, Tone};
use crate::session::manager_personas::project_key;
use crate::session::SessionManager;

use super::{subagent_name, subagent_task_summary, SessionAgent, SummaryEntry, SummaryStatus};

#[derive(Debug, Clone)]
pub(super) struct EntryPersona {
    pub(super) persona: Persona,
    /// The name OMP knows the agent by, so the UI can still show it.
    pub(super) omp_id: String,
    /// The Project whose registry holds this name; `None` once freed, so a name reused since by
    /// another agent is never freed a second time.
    held_in: Option<String>,
}

/// Claims or assigns a persona for each task spec; `None` for a spec that keeps its own name.
/// Does nothing when personas are off.
pub(super) async fn resolve(
    agent: &SessionAgent,
    args: &Value,
    specs: &[Value],
) -> Vec<Option<EntryPersona>> {
    let none = || specs.iter().map(|_| None).collect();
    let Some(manager) = agent.tool_manager() else {
        return none();
    };
    let settings = manager.settings.lock().await.get().agent_personas;
    if !settings.enabled {
        return none();
    }
    let project = manager
        .registry
        .lock()
        .await
        .get_session(agent.tool_session_id())
        .map(|session| project_key(session).to_string());
    let Some(project) = project else {
        return none();
    };
    let shared_agent = args.get("agent").and_then(Value::as_str);
    let mut registry = manager.personas();
    resolve_in(
        &mut registry,
        &project,
        agent.tool_session_id(),
        settings.tone,
        shared_agent,
        specs,
    )
}

fn resolve_in(
    registry: &mut PersonaRegistry,
    project: &str,
    session: &str,
    tone: Tone,
    shared_agent: Option<&str>,
    specs: &[Value],
) -> Vec<Option<EntryPersona>> {
    specs
        .iter()
        .map(|spec| {
            let name = subagent_name(spec)?;
            let persona = registry.claim(project, &name, session).or_else(|| {
                let purpose = Spec {
                    agent: spec
                        .get("agent")
                        .and_then(Value::as_str)
                        .or(shared_agent)
                        .map(str::to_string),
                    task: subagent_task_summary(spec),
                };
                assign_display_persona(registry, project, session, &name, tone, &purpose)
            })?;
            Some(EntryPersona {
                persona,
                omp_id: name,
                held_in: Some(project.to_string()),
            })
        })
        .collect()
}

/// Frees the names of the `entries` that still hold one.
fn release<'a>(manager: &SessionManager, entries: impl Iterator<Item = &'a mut SummaryEntry>) {
    let mut registry = None;
    for entry in entries {
        let Some(held) = entry.persona.as_mut() else {
            continue;
        };
        let Some(project) = held.held_in.take() else {
            continue;
        };
        registry
            .get_or_insert_with(|| manager.personas())
            .release(&project, &held.persona.task_name);
    }
}

/// Frees the name of every subagent that is no longer running; called wherever a status moves.
pub(super) fn release_settled(manager: Option<&SessionManager>, summaries: &mut [SummaryEntry]) {
    if let Some(manager) = manager {
        release(
            manager,
            summaries
                .iter_mut()
                .filter(|entry| entry.status != SummaryStatus::Running),
        );
    }
}

/// Frees every name the subagents in `summaries` hold, running or not.
pub(super) fn release_all(manager: Option<&SessionManager>, summaries: &mut [SummaryEntry]) {
    if let Some(manager) = manager {
        release(manager, summaries.iter_mut());
    }
}

/// Frees every name this Session holds, whether or not its subagents have settled: its agent was
/// stopped, paused, archived or deleted, or the app is quitting.
pub(in crate::session) async fn release_session(agent: &SessionAgent) {
    let Some(manager) = agent.tool_manager() else {
        return;
    };
    agent
        .with_subagents_state(|s| release_all(Some(&manager), &mut s.summaries))
        .await;
    manager.personas().release_session(agent.tool_session_id());
}

#[cfg(test)]
#[path = "subagents_persona.test.rs"]
mod tests;
