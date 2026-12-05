// The one persona registry of the app, owned by the `SessionManager` so the host tool, the
// subagent hook and Session end share it, and the life of a Manager's persona: stored on its
// Session, freed while it is idle with no live Staff, claimed again when it works.

use std::sync::{Arc, Mutex as StdMutex, MutexGuard};
use std::time::Instant;

use crate::personas::registry::{PersonaRegistry, Spec};
use crate::personas::{Persona, Tone};
use crate::session::{SessionAgent, SessionManager, SessionStatus};
use crate::store::registry::{Session, SessionPatch};

/// A std mutex: every use is a short, non-awaiting step on in-memory state.
pub struct PersonaSlot(StdMutex<PersonaRegistry>);

impl Default for PersonaSlot {
    fn default() -> Self {
        Self(StdMutex::new(PersonaRegistry::new(Arc::new(Instant::now))))
    }
}

impl SessionManager {
    /// The registry of reserved and running personas, shared by every Project.
    pub fn personas(&self) -> MutexGuard<'_, PersonaRegistry> {
        self.personas.0.lock().expect("persona registry poisoned")
    }

    /// Gives a new Manager Session its persona, holds it as running and stores it on the Session.
    /// `None` when personas are off or the Session is gone. This is the call `refract_create_session`
    /// makes for the Manager profile; nothing else sets a Manager persona.
    pub async fn assign_manager_persona(&self, session_id: &str, spec: &Spec) -> Option<Persona> {
        let tone = self.persona_tone().await?;
        let session = self
            .registry
            .lock()
            .await
            .get_session(session_id)
            .cloned()?;
        let persona = self
            .personas()
            .assign_running(project_key(&session), session_id, tone, spec);
        self.store_manager_persona(session_id, &persona).await;
        Some(persona)
    }

    /// The persona a Manager launches or works under: the stored one when its name is still free,
    /// otherwise a new one that replaces it on the Session. `None` for a Session with no stored
    /// persona, or when personas are off.
    pub async fn reclaim_manager_persona(&self, session_id: &str) -> Option<Persona> {
        let tone = self.persona_tone().await?;
        let session = self
            .registry
            .lock()
            .await
            .get_session(session_id)
            .cloned()?;
        let stored = session.persona.clone()?;
        let persona = reclaim(
            &mut self.personas(),
            project_key(&session),
            session_id,
            tone,
            &stored,
        );
        if persona != stored {
            self.store_manager_persona(session_id, &persona).await;
        }
        Some(persona)
    }

    async fn persona_tone(&self) -> Option<Tone> {
        let settings = self.settings.lock().await.get().agent_personas;
        settings.enabled.then_some(settings.tone)
    }

    async fn has_manager_persona(&self, session_id: &str) -> bool {
        self.registry
            .lock()
            .await
            .get_session(session_id)
            .is_some_and(|session| session.persona.is_some())
    }

    async fn store_manager_persona(&self, session_id: &str, persona: &Persona) {
        let patch = SessionPatch {
            persona: Some(persona.clone()),
            ..Default::default()
        };
        if let Err(err) = self
            .registry
            .lock()
            .await
            .update_session(session_id, patch)
            .await
        {
            log::warn!("personas: could not store the Manager persona of {session_id}: {err:?}");
        }
    }
}

/// The Project a Session's personas are unique within: its repository, or one shared bucket for
/// Sessions that have none.
pub fn project_key(session: &Session) -> &str {
    session.repository_id.as_deref().unwrap_or("personal")
}

/// Holds `stored` again for `session` when nothing else has its name; a name taken meanwhile gets
/// a new persona with a generic title, because the work the old title described is not known here.
fn reclaim(
    registry: &mut PersonaRegistry,
    project: &str,
    session: &str,
    tone: Tone,
    stored: &Persona,
) -> Persona {
    if registry.adopt_running(project, stored, session) {
        stored.clone()
    } else {
        registry.assign_running(project, session, tone, &Spec::default())
    }
}

/// Keeps a Manager's registry name in step with its status: an idle Manager with no running Staff
/// frees it (Staff names are freed one by one as they settle), a working one holds it again unless
/// another agent took it meanwhile. Sessions with no stored persona are untouched.
pub(in crate::session) async fn sync_with_status(agent: &SessionAgent) {
    let status = agent.status().await;
    if !matches!(status, SessionStatus::Idle | SessionStatus::Working) {
        return;
    }
    let Some(manager) = agent.tool_manager() else {
        return;
    };
    if !manager.has_manager_persona(agent.session_id()).await {
        return;
    }
    if status == SessionStatus::Working {
        manager.reclaim_manager_persona(agent.session_id()).await;
        return;
    }
    let running = super::subagents::subagent_count(agent)
        .await
        .and_then(|count| count.get("running").and_then(serde_json::Value::as_u64))
        .unwrap_or(0);
    if running == 0 {
        manager.personas().release_session(agent.session_id());
    }
}

#[cfg(test)]
#[path = "manager_personas.test.rs"]
mod tests;
