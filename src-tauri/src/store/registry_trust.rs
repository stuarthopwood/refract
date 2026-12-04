// Consent before loading a Project's agent configuration (FR-604): the Project's trust flag and
// the rule every launch and every `omp` or git call in a worktree reads.

use super::{Registry, RegistryStore, Repository, Session, REGISTRY_VERSION};
use crate::git::repo_trust::RepoTrust;
use crate::store::registry_error::RegistryStoreError;

impl Repository {
    /// The one place a Project's trust becomes a git/`gh` decision: a fork branch never counts as
    /// trusted, whatever the developer decided for the Project.
    pub fn repo_trust(&self, from_fork: bool) -> RepoTrust {
        RepoTrust::of(self.trusted && !from_fork)
    }
}

impl Session {
    /// Whether the Project's agent configuration (MCP servers, hooks, extensions) may load for this
    /// Session. A fork branch never loads it; a Project the developer did not trust never does.
    /// The Personal Agent has no Project, so nothing is held back.
    pub fn loads_project_config(&self, repositories: &[Repository]) -> bool {
        if self.is_personal() {
            return true;
        }
        self.repository_id
            .as_deref()
            .and_then(|id| repositories.iter().find(|r| r.id == id))
            .is_some_and(|r| r.repo_trust(self.branch_untrusted).is_trusted())
    }

    /// `loads_project_config` as the git layer's decision: what every repo-local git and `gh` call
    /// for this Session passes along.
    pub fn project_trust(&self, repositories: &[Repository]) -> RepoTrust {
        RepoTrust::of(self.loads_project_config(repositories))
    }
}

impl Registry {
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

    /// `Session::project_trust` against this store's Projects.
    pub fn project_trust(&self, session: &Session) -> RepoTrust {
        session.project_trust(&self.data.repositories)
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
