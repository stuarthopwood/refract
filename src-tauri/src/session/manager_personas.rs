// The one persona registry of the app, owned by the `SessionManager` so the host tool, the
// subagent hook and Session end share it.

use std::sync::{Arc, Mutex as StdMutex, MutexGuard};
use std::time::Instant;

use crate::personas::registry::PersonaRegistry;
use crate::session::SessionManager;
use crate::store::registry::Session;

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
}

/// The Project a Session's personas are unique within: its repository, or one shared bucket for
/// Sessions that have none.
pub fn project_key(session: &Session) -> &str {
    session.repository_id.as_deref().unwrap_or("personal")
}
