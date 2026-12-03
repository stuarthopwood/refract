// The delete-pending marker on a Session's registry row (#657, FR-555, FR-561). Each method
// persists once and rolls the in-memory change back on a failed write, as `remove_session` does.

use serde::{Deserialize, Serialize};

use super::{RegistryStore, Session};
use crate::store::registry_error::{RegistryError, RegistryErrorCode, RegistryStoreError};

/// What a delete could not finish. Written in kebab-case, which the renderer reads as-is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DeleteResidue {
    Worktree,
    Branch,
    Conversation,
    /// The worktree now holds more than the developer confirmed losing.
    NeedsConfirm,
    /// A named program holds a file in the worktree.
    Held,
    /// Everything else was removed but the registry row could not be.
    Row,
}

/// Written before the agent is stopped or anything is removed; cleared only with the row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletePending {
    pub started_at: String,
    /// The counts the developer confirmed; a resume refuses when the worktree now exceeds them.
    pub confirmed_uncommitted: i64,
    pub confirmed_unpushed: i64,
    #[serde(default)]
    pub residue: Vec<DeleteResidue>,
}

impl DeletePending {
    pub fn new(started_at: String, confirmed_uncommitted: i64, confirmed_unpushed: i64) -> Self {
        Self {
            started_at,
            confirmed_uncommitted,
            confirmed_unpushed,
            residue: Vec::new(),
        }
    }
}

impl RegistryStore {
    /// Marks `id` as being deleted; a failed write leaves the row unmarked.
    pub async fn mark_delete_pending(
        &mut self,
        id: &str,
        pending: DeletePending,
    ) -> Result<(), RegistryStoreError> {
        self.replace_delete_pending(id, Some(pending)).await
    }

    /// Replaces the residue on a marked row, so the row says exactly what is left. The residue
    /// stays in memory when the write fails: the disk refusing is itself a reason the row is left,
    /// and the Retry must show.
    pub async fn record_delete_residue(
        &mut self,
        id: &str,
        residue: Vec<DeleteResidue>,
    ) -> Result<(), RegistryStoreError> {
        let Some(session) = self.data.sessions.iter_mut().find(|s| s.id == id) else {
            return Err(not_marked(id).into());
        };
        let Some(pending) = session.delete_pending.as_mut() else {
            return Err(not_marked(id).into());
        };
        pending.residue = residue;
        self.persist().await.map_err(Into::into)
    }

    /// Takes the marker off a row whose delete was refused after it was marked.
    pub async fn clear_delete_pending(&mut self, id: &str) -> Result<(), RegistryStoreError> {
        self.replace_delete_pending(id, None).await
    }

    async fn replace_delete_pending(
        &mut self,
        id: &str,
        pending: Option<DeletePending>,
    ) -> Result<(), RegistryStoreError> {
        let session = self
            .data
            .sessions
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| {
                RegistryError::new(
                    RegistryErrorCode::NotFound,
                    format!("Session not found: {id}"),
                )
            })?;
        let previous = std::mem::replace(&mut session.delete_pending, pending);
        if let Err(err) = self.persist().await {
            if let Some(session) = self.data.sessions.iter_mut().find(|s| s.id == id) {
                session.delete_pending = previous;
            }
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(())
    }

    /// Every row whose delete started and did not finish, in registry order.
    pub fn delete_pending_sessions(&self) -> Vec<Session> {
        self.data
            .sessions
            .iter()
            .filter(|s| s.delete_pending.is_some())
            .cloned()
            .collect()
    }
}

fn not_marked(id: &str) -> RegistryError {
    RegistryError::new(
        RegistryErrorCode::NotFound,
        format!("Session is not being deleted: {id}"),
    )
}
