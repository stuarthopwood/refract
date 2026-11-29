// Builds the Session cleanup dry run (#476, FR-271 to FR-273): what would be archived, what would
// be deleted and what is skipped with a reason. It reads the registry and the world through a
// probe and changes nothing, so the preview, the scheduler and a manual run share one rule set.

use std::collections::HashMap;
use std::future::Future;
use std::path::Path;

use serde::Serialize;

use super::eligibility::{archive_due, archive_window_open, delete_due, SkipReason};
use crate::github::pr_merged::{merged_pr_for_branch, MergedLookup};
use crate::ipc::sessions_lifecycle::delete_in_flight::is_deleting;
use crate::ipc::{now_iso8601, AppState};
use crate::session::SessionStatus;
use crate::store::registry::{Registry, Session};
use crate::store::session_tree::live_children;
use crate::store::settings::SessionCleanup;
use crate::usage::timeutil::parse_iso_ms;

/// Most Sessions one run deletes, so a wrong rule cannot empty the list in a single pass (FR-272).
pub const DELETE_CAP: usize = 10;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupArchiveRow {
    pub session_id: String,
    pub title: String,
    pub branch: String,
    pub pr_number: u64,
    pub pr_merged_at: String,
    pub last_activity_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupDeleteRow {
    pub session_id: String,
    pub title: String,
    pub branch: String,
    pub archived_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SkipAction {
    Archive,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupSkippedRow {
    pub session_id: String,
    pub title: String,
    pub action: SkipAction,
    pub reason: SkipReason,
}

/// The `CleanupPlan` of `contracts/ipc.md` and `src/shared/model.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupPlan {
    pub generated_at: String,
    pub archive: Vec<CleanupArchiveRow>,
    pub delete: Vec<CleanupDeleteRow>,
    pub skipped: Vec<CleanupSkippedRow>,
    /// Delete-eligible Sessions that did not fit under `DELETE_CAP`; the next run picks them up.
    pub delete_capped: u32,
}

/// Everything the plan needs from outside the registry rows, so tests need no `gh`, git or agents.
pub(crate) trait PlanProbe: Sync {
    fn is_deleting(&self, id: &str) -> bool;
    fn is_visible(&self, id: &str) -> bool;
    fn status(&self, id: &str) -> impl Future<Output = Option<SessionStatus>> + Send;
    fn merged(&self, session: &Session) -> impl Future<Output = MergedLookup> + Send;
    /// Why deleting this Session would lose work or be refused; `None` when it is safe.
    fn delete_blocker(&self, session: &Session) -> impl Future<Output = Option<SkipReason>> + Send;
}

/// Why a Session that is otherwise due must be left alone right now, from live state only.
async fn busy_reason<P: PlanProbe>(probe: &P, session: &Session) -> Option<SkipReason> {
    if probe.is_deleting(&session.id) {
        return Some(SkipReason::Deleting);
    }
    match probe.status(&session.id).await {
        Some(SessionStatus::Working) => return Some(SkipReason::Running),
        Some(SessionStatus::NeedsYou) => return Some(SkipReason::NeedsYou),
        _ => {}
    }
    probe
        .is_visible(&session.id)
        .then_some(SkipReason::OpenInPane)
}

fn skipped(session: &Session, action: SkipAction, reason: SkipReason) -> CleanupSkippedRow {
    CleanupSkippedRow {
        session_id: session.id.clone(),
        title: session.name.clone(),
        action,
        reason,
    }
}

async fn plan_archives<P: PlanProbe>(
    probe: &P,
    sessions: &[Session],
    days: Option<u32>,
    now_ms: i64,
    plan: &mut CleanupPlan,
) {
    for session in sessions
        .iter()
        .filter(|s| archive_window_open(s, now_ms, days))
    {
        let blocked = if session.is_personal() {
            Some(SkipReason::Personal)
        } else if let Some(reason) = busy_reason(probe, session).await {
            Some(reason)
        } else {
            live_children(sessions, &session.id)
                .next()
                .map(|_| SkipReason::HasChildren)
        };
        if let Some(reason) = blocked {
            plan.skipped
                .push(skipped(session, SkipAction::Archive, reason));
            continue;
        }
        match probe.merged(session).await {
            MergedLookup::Merged {
                number, merged_at, ..
            } if archive_due(session, &merged_at, now_ms, days) => {
                plan.archive.push(CleanupArchiveRow {
                    session_id: session.id.clone(),
                    title: session.name.clone(),
                    branch: session.branch.clone().unwrap_or_default(),
                    pr_number: number,
                    pr_merged_at: merged_at,
                    last_activity_at: session.last_activity_at.clone(),
                })
            }
            MergedLookup::Unavailable => plan.skipped.push(skipped(
                session,
                SkipAction::Archive,
                SkipReason::PrUnavailable,
            )),
            _ => {}
        }
    }
}

async fn plan_deletes<P: PlanProbe>(
    probe: &P,
    sessions: &[Session],
    days: Option<u32>,
    now_ms: i64,
    plan: &mut CleanupPlan,
) {
    let mut due: Vec<(i64, &Session)> = sessions
        .iter()
        .filter(|s| delete_due(s, now_ms, days))
        .filter_map(|s| Some((parse_iso_ms(s.archived_at.as_deref()?)?, s)))
        .collect();
    due.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.id.cmp(&b.1.id)));

    let mut ready: Vec<&Session> = Vec::new();
    for (_, session) in due {
        match busy_reason(probe, session).await {
            Some(reason) => plan
                .skipped
                .push(skipped(session, SkipAction::Delete, reason)),
            None => ready.push(session),
        }
    }
    // The git and holder checks are the costly part, so they stop once the cap is filled.
    let mut capped = 0u32;
    for session in ready {
        if plan.delete.len() >= DELETE_CAP {
            capped += 1;
            continue;
        }
        if let Some(reason) = probe.delete_blocker(session).await {
            plan.skipped
                .push(skipped(session, SkipAction::Delete, reason));
            continue;
        }
        plan.delete.push(CleanupDeleteRow {
            session_id: session.id.clone(),
            title: session.name.clone(),
            branch: session.branch.clone().unwrap_or_default(),
            archived_at: session.archived_at.clone().unwrap_or_default(),
        });
    }
    plan.delete_capped = capped;
}

pub(crate) async fn plan_with<P: PlanProbe>(
    probe: &P,
    sessions: &[Session],
    settings: SessionCleanup,
    now_ms: i64,
    generated_at: String,
) -> CleanupPlan {
    let mut plan = CleanupPlan {
        generated_at,
        archive: Vec::new(),
        delete: Vec::new(),
        skipped: Vec::new(),
        delete_capped: 0,
    };
    plan_archives(
        probe,
        sessions,
        settings.archive_after_days,
        now_ms,
        &mut plan,
    )
    .await;
    plan_deletes(
        probe,
        sessions,
        settings.delete_after_days,
        now_ms,
        &mut plan,
    )
    .await;
    plan
}

/// The live probe: the Session manager, `gh` through `pr_merged`, `delete_check` and the holder
/// check. Repository paths are snapshotted once so the registry lock is not held across them.
pub(super) struct LiveProbe<'a> {
    pub(super) state: &'a AppState,
    repository_paths: HashMap<String, String>,
}

impl<'a> LiveProbe<'a> {
    pub(super) fn new(state: &'a AppState, registry: &Registry) -> Self {
        Self {
            state,
            repository_paths: registry
                .repositories
                .iter()
                .map(|r| (r.id.clone(), r.path.clone()))
                .collect(),
        }
    }

    fn repository_path(&self, session: &Session) -> Option<&Path> {
        let repository_id = session.repository_id.as_deref()?;
        self.repository_paths
            .get(repository_id)
            .map(|p| Path::new(p.as_str()))
    }
}

impl PlanProbe for LiveProbe<'_> {
    fn is_deleting(&self, id: &str) -> bool {
        is_deleting(id)
    }

    fn is_visible(&self, id: &str) -> bool {
        self.state.session_manager.is_visible(id)
    }

    async fn status(&self, id: &str) -> Option<SessionStatus> {
        let agent = self.state.session_manager.get_agent(id)?;
        Some(agent.status().await)
    }

    async fn merged(&self, session: &Session) -> MergedLookup {
        let (Some(repo), Some(branch)) = (self.repository_path(session), session.branch.as_deref())
        else {
            return MergedLookup::Unavailable;
        };
        merged_pr_for_branch(&session.id, repo, branch, &session.created_at).await
    }

    async fn delete_blocker(&self, session: &Session) -> Option<SkipReason> {
        let (Some(repo), Some(worktree)) = (
            self.repository_path(session),
            session.worktree_path.as_deref(),
        ) else {
            return Some(SkipReason::Failed);
        };
        let branch = session.branch.as_deref().unwrap_or_default();
        let worktree = Path::new(worktree);
        // The same read guard the delete dialog's check holds, so a Retry cannot remove the worktree under git (#891).
        let Ok(_guard) = crate::fs::worktree_access::read_guard_bounded(&session.id).await else {
            return Some(SkipReason::Failed);
        };
        let check = match crate::git::worktree_delete_check::delete_check_for_session(
            repo, worktree, branch,
        )
        .await
        {
            Ok(check) => check,
            Err(_) => return Some(SkipReason::Failed),
        };
        if check.uncommitted_files > 0 {
            return Some(SkipReason::Uncommitted);
        }
        // Without an upstream, `unpushed_commits` already counts commits on no remote at all.
        if check.unpushed_commits > 0 {
            return Some(SkipReason::Unpushed);
        }
        match crate::git::worktree_holders::check_named_holders(repo, worktree, &[]).await {
            Ok(()) => None,
            Err(_) => Some(SkipReason::Holder),
        }
    }
}

/// The dry run: reads the registry and settings snapshot passed in and changes nothing.
pub async fn build_plan(state: &AppState, settings: SessionCleanup, now_ms: i64) -> CleanupPlan {
    let registry = state.registry.lock().await.snapshot();
    let probe = LiveProbe::new(state, &registry);
    plan_with(&probe, &registry.sessions, settings, now_ms, now_iso8601()).await
}

#[cfg(test)]
#[path = "plan.test.rs"]
mod tests;
