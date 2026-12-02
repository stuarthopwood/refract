// The one entry point: ownership, then exclude, then render, then write, then record the hash.
// No outcome and no log line carries an env value, header or token; notices are fixed text.

use super::exclude;
use super::model::McpPolicy;
use super::ownership::{self, Ownership, Target, REPOSITORY_OWNS, SESSION_OWNS};
use super::render::{blocker, render, wanted};
use super::user_servers::UserServers;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The file was written, or Refract's own file was removed because the policy changes nothing.
    Applied,
    /// Nothing to write and nothing of Refract's to remove.
    Unchanged,
    /// The policy cannot take effect; nothing was written, and Refract's own stale file is gone.
    Unavailable(&'static str),
    /// Something failed; nothing was written. The text holds no copied value.
    Failed(String),
}

pub async fn apply(target: &Target, policy: &McpPolicy, user: &UserServers) -> Outcome {
    let rendered = render(policy, user);
    // Set only when the policy asks for entries and omp would honour none of them.
    let blocked = if rendered.is_none() {
        wanted(policy, user)
            .keys()
            .find_map(|name| blocker(user, name))
    } else {
        None
    };
    // The usual launch, with no policy and no file, never needs git.
    if rendered.is_none() && ownership::disk_ownership(target).await == Ownership::Absent {
        return blocked.map_or(Outcome::Unchanged, Outcome::Unavailable);
    }
    let owner = match ownership::check(target).await {
        Ok(owner) => owner,
        Err(notice) => return Outcome::Failed(notice),
    };
    match (owner, rendered) {
        (Ownership::Repository, Some(_)) => Outcome::Unavailable(REPOSITORY_OWNS),
        (Ownership::Session, Some(_)) => Outcome::Unavailable(SESSION_OWNS),
        (Ownership::Repository | Ownership::Session | Ownership::Absent, None) => {
            blocked.map_or(Outcome::Unchanged, Outcome::Unavailable)
        }
        (Ownership::Ours, None) => {
            // A stale file would keep applying what omp is now told to ignore.
            if tokio::fs::remove_file(target.policy_file()).await.is_err() {
                return Outcome::Failed("Could not remove Refract's .omp/mcp.json".into());
            }
            ownership::forget_record(target).await;
            blocked.map_or(Outcome::Applied, Outcome::Unavailable)
        }
        (Ownership::Absent | Ownership::Ours, Some(value)) => write(target, &value).await,
    }
}

async fn write(target: &Target, value: &serde_json::Value) -> Outcome {
    if let Err(notice) = exclude::ensure(&target.worktree).await {
        return Outcome::Failed(notice);
    }
    if crate::store::atomic_json::write_json_file(&target.policy_file(), value)
        .await
        .is_err()
    {
        return Outcome::Failed("Could not write .omp/mcp.json".into());
    }
    if ownership::record_written(target).await.is_err() {
        // Without the record the file reads as the Session's own, so take it back out.
        let _ = tokio::fs::remove_file(target.policy_file()).await;
        return Outcome::Failed("Could not record the hash of .omp/mcp.json".into());
    }
    Outcome::Applied
}

/// Session delete: removes the file only when its hash is the recorded one, then the record.
/// Needs no git, because the worktree may already be gone.
pub async fn cleanup(target: &Target) {
    if ownership::disk_ownership(target).await == Ownership::Ours {
        if let Err(err) = tokio::fs::remove_file(target.policy_file()).await {
            log::warn!(
                "mcp policy: could not remove the policy file ({:?})",
                err.kind()
            );
        }
    }
    ownership::forget_record(target).await;
}

#[cfg(test)]
#[path = "apply.test.rs"]
mod tests;
