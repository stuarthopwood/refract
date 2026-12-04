// Consent before loading a Project's agent configuration (FR-604): the Project's trust flag and
// the rule every launch and every `omp` or git call in a worktree reads.

use super::{Registry, RegistryStore, Repository, Session, REGISTRY_VERSION};
use crate::store::registry_error::RegistryStoreError;

impl Session {
    /// Whether the Project's agent configuration (MCP servers, hooks, extensions) may load for this
    /// Session. A fork branch never loads it; a Project the developer did not trust never does.
    /// The Personal Agent has no Project, so nothing is held back.
    pub fn loads_project_config(&self, repositories: &[Repository]) -> bool {
        if self.is_personal() {
            return true;
        }
        !self.branch_untrusted
            && self
                .repository_id
                .as_deref()
                .and_then(|id| repositories.iter().find(|r| r.id == id))
                .is_some_and(|r| r.trusted)
    }
}

impl Registry {
    /// Whether a Project the developer trusted holds `id`; a missing Project is untrusted.
    pub fn is_repository_trusted(&self, id: &str) -> bool {
        self.repositories.iter().any(|r| r.id == id && r.trusted)
    }

    /// Registries from before Project trust (version 1) hold Projects that already loaded their
    /// configuration, so they stay trusted; every Project added afterwards starts untrusted.
    /// Returns whether anything changed and the file needs saving.
    pub(crate) fn migrate_project_trust(&mut self) -> bool {
        if self.version >= REGISTRY_VERSION {
            return false;
        }
        for repository in &mut self.repositories {
            repository.trusted = true;
        }
        self.version = REGISTRY_VERSION;
        true
    }
}

impl RegistryStore {
    /// `Session::loads_project_config` against this store's Projects, without copying them.
    pub fn loads_project_config(&self, session: &Session) -> bool {
        session.loads_project_config(&self.data.repositories)
    }

    /// Records the developer's trust decision for a Project; rolls back on a failed write.
    pub async fn update_repository_trusted(
        &mut self,
        id: &str,
        trusted: bool,
    ) -> Result<Repository, RegistryStoreError> {
        let index = self.repository_index(id)?;
        let previous = std::mem::replace(&mut self.data.repositories[index].trusted, trusted);
        if let Err(err) = self.persist().await {
            self.data.repositories[index].trusted = previous;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.repositories[index].clone())
    }
}

#[cfg(test)]
#[path = "registry_trust.test.rs"]
mod tests;
