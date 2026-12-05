// `registry.json` store; `worktreePath` is unique across Sessions, `branch` within a Repository.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::atomic_json::{quarantine, read_json_file, write_json_file};
pub use super::registry_error::{
    RegistryError, RegistryErrorCode, RegistryStoreError, REPOSITORY_HAS_SESSIONS_MESSAGE,
};
use super::session_kind::{
    check_new_session, check_session_patch, personal_agent_protected, warn_duplicate_personal,
};
pub use super::session_kind::{ProjectBinding, SessionKind};
use crate::personas::Persona;

/// A persisted Repository; `remote` is computed on demand and never stored in `registry.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub id: String,
    pub path: String,
    pub name: String,
    pub default_branch: String,
    pub added_at: String,
    /// Project colour for its Session list header (#887); absent until chosen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<ProjectColor>,
    /// Per-Project MCP policy override (#2155); absent means the global default applies.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_policy: Option<crate::mcp_policy::McpPolicy>,
    /// Folders omp always asks about for this Project's Sessions (#2525); absolute, validated on save.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub restricted_folders: Vec<String>,
    /// The developer trusted this Project's agent configuration; absent reads as untrusted. Always
    /// written, so a consumer never has to guess what an absent field means (FR-613).
    #[serde(default)]
    pub trusted: bool,
}

/// A Project colour: a named preset or a custom hex stored as typed (#887).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProjectColor {
    Preset { id: String },
    Custom { hex: String },
}

#[path = "registry_delete_pending.rs"]
mod delete_pending;
pub use delete_pending::{DeletePending, DeleteResidue};
#[path = "registry_trust.rs"]
mod trust;

/// A persisted Session. The stopped-on-request fields collapse absent/null into `None`: nothing
/// reads the "explicitly null" state.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    #[serde(default)]
    pub kind: SessionKind,
    /// The four Project fields are `None` (serialised `null`) only for a `personal` Session.
    #[serde(default)]
    pub repository_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub base_branch: Option<String>,
    #[serde(default)]
    pub worktree_path: Option<String>,
    pub session_dir: Option<String>,
    pub current_conversation: Option<String>,
    pub last_message_count: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_model: Option<LastModel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_thinking_level: Option<String>,
    pub created_at: String,
    pub last_activity_at: String,
    pub archived_at: Option<String>,
    /// `"cleanup"` when auto-cleanup archived this Session; absent for a hand archive (#476).
    /// Anything else in the file reads as absent, so only cleanup can ever be what is trusted.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "read_archived_by"
    )]
    pub archived_by: Option<String>,
    /// Hide-from-list flag, independent of `archived_at` (#748).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_turn_subagents: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_on_request_conversation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped_on_request_at_size: Option<i64>,
    /// Persisted `State.pinned`, so a hand-picked model survives a restart (#741).
    /// Old registries without the field read as `false`.
    #[serde(default)]
    pub pinned_model: bool,
    /// `Some` while paused: queued message texts to resend on Resume; never auto-resumes (#477).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused_held: Option<Vec<String>>,
    /// The issue this Session was started from; absent for every other Session (#1310).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_issue: Option<OriginIssue>,
    /// The parent Session when this is a Child Session; absent for a root Session (#1859).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_session_id: Option<String>,
    /// Set before a delete removes anything; a restart resumes it (#657, FR-555).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delete_pending: Option<DeletePending>,
    /// Started from a fork branch: its agent configuration is never loaded, trusted Project or not.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub branch_untrusted: bool,
    /// A Manager Session (#2673): a Director's child that owns one goal; written once, with the row.
    /// Old rows read `false`.
    #[serde(default)]
    pub manager: bool,
    /// A Manager's persona, kept across restarts so it is the same at every launch; absent for
    /// every other Session, whose personas live only in the in-memory registry (#2675, FR-757).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::personas::validate::valid_or_none"
    )]
    pub persona: Option<Persona>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginIssue {
    pub number: u64,
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastModel {
    pub provider: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// Only the value cleanup writes is read back; a hand-edited or future value reads as none.
fn read_archived_by<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_str()
        .filter(|v| *v == ARCHIVED_BY_CLEANUP)
        .map(str::to_string))
}

/// The `archived_by` value for a Session archived by auto-cleanup.
pub const ARCHIVED_BY_CLEANUP: &str = "cleanup";

/// A partial update to one `Session`. Tri-state fields: `None` = unchanged, `Some(None)` = clear,
/// `Some(Some(v))` = set; other fields are only ever set, so `None` = unchanged.
#[derive(Debug, Clone, Default)]
pub struct SessionPatch {
    pub last_activity_at: Option<String>,
    pub session_dir: Option<String>,
    pub current_conversation: Option<Option<String>>,
    pub last_message_count: Option<Option<i64>>,
    pub last_model: Option<LastModel>,
    pub last_thinking_level: Option<Option<String>>,
    // Tri-state: launch must be able to reset these to `null` (#786).
    pub stopped_on_request_conversation: Option<Option<String>>,
    pub stopped_on_request_at_size: Option<Option<i64>>,
    pub archived_at: Option<Option<String>>,
    /// Tri-state (`Some(None)` = clear), written in the same update as `archived_at` (#476).
    pub archived_by: Option<Option<String>>,
    /// Set only: a Manager keeps a persona for its life, and a new one replaces it (#2675).
    pub persona: Option<Persona>,
    /// Tri-state (`Some(None)` = unhide) (#748).
    pub hidden_at: Option<Option<String>>,
    /// Set on every model pin and role un-pin (#741).
    pub pinned_model: Option<bool>,
    /// Tri-state (`Some(None)` = resume) (#477).
    pub paused_held: Option<Option<Vec<String>>>,
    /// Tri-state (`Some(None)` = un-nest) (#1859).
    pub parent_session_id: Option<Option<String>>,
}

/// The full contents of `registry.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Registry {
    pub version: u8,
    #[serde(default)]
    pub repositories: Vec<Repository>,
    #[serde(default)]
    pub sessions: Vec<Session>,
}

/// Version 2 added the per-Project trust flag; version 1 files predate it (see `registry_trust`).
pub const REGISTRY_VERSION: u8 = 2;

fn default_registry() -> Registry {
    Registry {
        version: REGISTRY_VERSION,
        repositories: Vec::new(),
        sessions: Vec::new(),
    }
}

pub struct RegistryStore {
    file: PathBuf,
    data: Registry,
}

impl RegistryStore {
    pub async fn open(dir: &Path) -> std::io::Result<Self> {
        let file = dir.join("registry.json");
        let mut data = read_json_file(&file, default_registry).await?;
        // A `project` row missing a field is a malformed file, never a `personal` Session.
        if data.sessions.iter().any(|s| !s.is_well_formed()) {
            quarantine(&file).await;
            data = default_registry();
        }
        if data.migrate_project_trust() {
            // A failed save leaves version 1 on disk, so the next launch migrates the same file again.
            let _ = write_json_file(&file, &data).await;
        }
        Ok(Self { file, data })
    }

    /// The directory holding `registry.json`, where the other stores keep their files too.
    pub fn data_dir(&self) -> &Path {
        self.file.parent().unwrap_or(Path::new("."))
    }

    /// Separate from `open`, which runs before the logger plugin and would drop the line.
    pub fn warn_duplicate_personal(&self) {
        warn_duplicate_personal(&self.data);
    }

    pub fn snapshot(&self) -> Registry {
        Registry {
            version: REGISTRY_VERSION,
            repositories: self.data.repositories.clone(),
            sessions: self.data.sessions.clone(),
        }
    }

    async fn persist(&self) -> std::io::Result<()> {
        write_json_file(&self.file, &self.data).await
    }

    fn repository_index(&self, id: &str) -> Result<usize, RegistryError> {
        self.data
            .repositories
            .iter()
            .position(|r| r.id == id)
            .ok_or_else(|| {
                RegistryError::new(
                    RegistryErrorCode::NotFound,
                    format!("Project not found: {id}"),
                )
            })
    }

    pub async fn add_repository(&mut self, r: Repository) -> Result<(), RegistryStoreError> {
        if self
            .data
            .repositories
            .iter()
            .any(|existing| same_path(&existing.path, &r.path))
        {
            return Err(RegistryError::new(
                RegistryErrorCode::Duplicate,
                format!("Project already added: {}", r.path),
            )
            .into());
        }
        self.data.repositories.push(r);
        self.persist().await?;
        Ok(())
    }

    /// Display-name-only edit (#480); rolls back on a failed write so memory matches disk.
    pub async fn update_repository_name(
        &mut self,
        id: &str,
        name: String,
    ) -> Result<Repository, RegistryStoreError> {
        let index = self.repository_index(id)?;
        let previous_name = self.data.repositories[index].name.clone();
        self.data.repositories[index].name = name;
        if let Err(err) = self.persist().await {
            self.data.repositories[index].name = previous_name;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.repositories[index].clone())
    }

    /// Sets or clears a Repository's Project colour; rolls back on a failed write (#887).
    pub async fn update_repository_color(
        &mut self,
        id: &str,
        color: Option<ProjectColor>,
    ) -> Result<Repository, RegistryStoreError> {
        let index = self.repository_index(id)?;
        let previous = std::mem::replace(&mut self.data.repositories[index].color, color);
        if let Err(err) = self.persist().await {
            self.data.repositories[index].color = previous;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.repositories[index].clone())
    }

    /// Replaces a Project's restricted folders; rolls back on a failed write (#2525).
    pub async fn update_repository_restricted_folders(
        &mut self,
        id: &str,
        folders: Vec<String>,
    ) -> Result<Repository, RegistryStoreError> {
        let index = self.repository_index(id)?;
        let previous = std::mem::replace(
            &mut self.data.repositories[index].restricted_folders,
            folders,
        );
        if let Err(err) = self.persist().await {
            self.data.repositories[index].restricted_folders = previous;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.repositories[index].clone())
    }

    /// Sets or clears a Project's MCP policy override; rolls back on a failed write (#2155).
    pub async fn update_repository_mcp_policy(
        &mut self,
        id: &str,
        policy: Option<crate::mcp_policy::McpPolicy>,
    ) -> Result<Repository, RegistryStoreError> {
        let index = self.repository_index(id)?;
        let previous = std::mem::replace(&mut self.data.repositories[index].mcp_policy, policy);
        if let Err(err) = self.persist().await {
            self.data.repositories[index].mcp_policy = previous;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.repositories[index].clone())
    }

    pub async fn remove_repository(&mut self, id: &str) -> Result<(), RegistryStoreError> {
        let index = self
            .data
            .repositories
            .iter()
            .position(|r| r.id == id)
            .ok_or_else(|| {
                RegistryError::new(
                    RegistryErrorCode::NotFound,
                    format!("Project not found: {id}"),
                )
            })?;
        if self
            .data
            .sessions
            .iter()
            .any(|s| s.repository_id.as_deref() == Some(id))
        {
            return Err(RegistryError::new(
                RegistryErrorCode::HasSessions,
                REPOSITORY_HAS_SESSIONS_MESSAGE,
            )
            .into());
        }
        let removed = self.data.repositories.remove(index);
        if let Err(err) = self.persist().await {
            // Restore unless a concurrent call removed it; best-effort save, as an earlier
            // queued write may already have persisted the removal.
            if !self.data.repositories.iter().any(|r| r.id == removed.id) {
                let insert_at = index.min(self.data.repositories.len());
                self.data.repositories.insert(insert_at, removed);
            }
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(())
    }

    pub async fn add_session(&mut self, s: Session) -> Result<(), RegistryStoreError> {
        check_new_session(&self.data, &s)?;
        let id = s.id.clone();
        self.data.sessions.push(s);
        if let Err(err) = self.persist().await {
            // The caller rolls back the worktree it just made on any failure here, so the
            // Session record must not outlive it.
            self.data.sessions.retain(|existing| existing.id != id);
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(())
    }

    pub async fn update_session_name(
        &mut self,
        id: &str,
        name: String,
    ) -> Result<Session, RegistryStoreError> {
        let index = self
            .data
            .sessions
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| {
                RegistryError::new(
                    RegistryErrorCode::NotFound,
                    format!("Session not found: {id}"),
                )
            })?;
        let previous_name = self.data.sessions[index].name.clone();
        self.data.sessions[index].name = name;
        if let Err(err) = self.persist().await {
            self.data.sessions[index].name = previous_name;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.sessions[index].clone())
    }

    /// Applies every `Some` field of `patch`, persists, and rolls back on a failed write.
    pub async fn update_session(
        &mut self,
        id: &str,
        patch: SessionPatch,
    ) -> Result<Session, RegistryStoreError> {
        let index = self
            .data
            .sessions
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| {
                RegistryError::new(
                    RegistryErrorCode::NotFound,
                    format!("Session not found: {id}"),
                )
            })?;
        check_session_patch(&self.data, index, &patch)?;
        let previous = self.data.sessions[index].clone();
        {
            let session = &mut self.data.sessions[index];
            if let Some(value) = patch.last_activity_at {
                session.last_activity_at = value;
            }
            if let Some(value) = patch.session_dir {
                session.session_dir = Some(value);
            }
            if let Some(value) = patch.current_conversation {
                session.current_conversation = value;
            }
            if let Some(value) = patch.last_message_count {
                session.last_message_count = value;
            }
            if let Some(value) = patch.last_model {
                session.last_model = Some(value);
            }
            if let Some(value) = patch.last_thinking_level {
                session.last_thinking_level = value;
            }
            if let Some(value) = patch.stopped_on_request_conversation {
                session.stopped_on_request_conversation = value;
            }
            if let Some(value) = patch.stopped_on_request_at_size {
                session.stopped_on_request_at_size = value;
            }
            if let Some(value) = patch.archived_by {
                session.archived_by = value;
            }
            if let Some(value) = patch.archived_at {
                session.archived_at = value;
            }
            if let Some(value) = patch.hidden_at {
                session.hidden_at = value;
            }
            if let Some(value) = patch.pinned_model {
                session.pinned_model = value;
            }
            if let Some(value) = patch.paused_held {
                session.paused_held = value;
            }
            if let Some(value) = patch.parent_session_id {
                session.parent_session_id = value;
            }
            if let Some(value) = patch.persona {
                session.persona = Some(value);
            }
        }
        if let Err(err) = self.persist().await {
            self.data.sessions[index] = previous;
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(self.data.sessions[index].clone())
    }

    /// Removes the Session and returns it (callers still need `session_dir`); rolls back on a
    /// failed write. Live children are re-rooted in the same persist so no write ever leaves a
    /// link to a Session that is gone (#1859); archived children keep their link.
    pub async fn remove_session(&mut self, id: &str) -> Result<Session, RegistryStoreError> {
        let index = self
            .data
            .sessions
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| {
                RegistryError::new(
                    RegistryErrorCode::NotFound,
                    format!("Session not found: {id}"),
                )
            })?;
        if self.data.sessions[index].is_personal() {
            return Err(personal_agent_protected().into());
        }
        let removed = self.data.sessions.remove(index);
        let mut rerooted = Vec::new();
        for child in &mut self.data.sessions {
            if child.archived_at.is_none() && child.parent_session_id.as_deref() == Some(id) {
                child.parent_session_id = None;
                rerooted.push(child.id.clone());
            }
        }
        if let Err(err) = self.persist().await {
            // Restore unless a concurrent call removed it; best-effort save, as an earlier
            // queued write may already have persisted the removal.
            if !self.data.sessions.iter().any(|s| s.id == removed.id) {
                let insert_at = index.min(self.data.sessions.len());
                self.data.sessions.insert(insert_at, removed.clone());
                // Links go back with the Session, unless the child was re-parented meanwhile.
                for child in &mut self.data.sessions {
                    if child.parent_session_id.is_none() && rerooted.contains(&child.id) {
                        child.parent_session_id = Some(id.to_string());
                    }
                }
            }
            let _ = self.persist().await;
            return Err(err.into());
        }
        Ok(removed)
    }

    pub fn get_session(&self, id: &str) -> Option<&Session> {
        self.data.sessions.iter().find(|s| s.id == id)
    }

    pub fn personal_session(&self) -> Option<&Session> {
        self.data.sessions.iter().find(|s| s.is_personal())
    }

    pub fn get_repository(&self, id: &str) -> Option<&Repository> {
        self.data.repositories.iter().find(|r| r.id == id)
    }

    /// The Projects, borrowed; callers that only look must not copy the registry with `snapshot`.
    pub fn repositories(&self) -> &[Repository] {
        &self.data.repositories
    }
}

/// Case-insensitive lexical path comparison; never touches the filesystem, so unborn worktrees work.
pub(crate) fn same_path(a: &str, b: &str) -> bool {
    resolve_path_lexical(a).to_lowercase() == resolve_path_lexical(b).to_lowercase()
}

/// Joins onto the cwd and lexically collapses `.`/`..`; unlike `canonicalize`, the path need not exist.
pub(crate) fn resolve_path_lexical(p: &str) -> String {
    use std::path::Component;

    let path = Path::new(p);
    let absolute: PathBuf = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(path)
    };

    let mut collapsed = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::ParentDir => {
                collapsed.pop();
            }
            Component::CurDir => {}
            other => collapsed.push(other.as_os_str()),
        }
    }
    collapsed.to_string_lossy().into_owned()
}

#[cfg(test)]
#[path = "registry_tests.rs"]
mod tests;
