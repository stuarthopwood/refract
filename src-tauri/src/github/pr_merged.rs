// Read-only lookup of whether a Session's branch ended in a merged pull request of its own
// repository. Session cleanup (#476) archives on this answer, so every doubt reads as "not merged".

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::github::gh::{gh_graphql, owner_repo_for, GraphqlValue};
use crate::usage::timeutil::parse_iso_ms;

/// A failed lookup is not retried for this long, so a broken `gh` is not spawned per Session.
const UNAVAILABLE_BACKOFF: Duration = Duration::from_secs(60);

/// A preview and the run after it are seconds apart; the cap keeps a stale answer short-lived.
const ANSWER_TTL: Duration = Duration::from_secs(300);

const URL_MAX_CHARS: usize = 2048;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergedLookup {
    Merged {
        number: u64,
        url: String,
        /// The pull request's `mergedAt`, as GitHub sent it.
        merged_at: String,
    },
    /// No pull request, an open one, a closed-unmerged one, another owner's, or one that predates
    /// the Session (a reused branch name).
    NotMerged,
    Unavailable,
}

static CACHE: Mutex<Option<HashMap<String, (MergedLookup, Instant)>>> = Mutex::new(None);

fn cached_at(session_id: &str, now: Instant) -> Option<MergedLookup> {
    let mut guard = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    match map.get(session_id) {
        Some((lookup, until)) if *until > now => Some(lookup.clone()),
        Some(_) => {
            map.remove(session_id);
            None
        }
        None => None,
    }
}

fn store_at(session_id: &str, lookup: &MergedLookup, now: Instant) {
    let ttl = match lookup {
        MergedLookup::Unavailable => UNAVAILABLE_BACKOFF,
        _ => ANSWER_TTL,
    };
    let mut guard = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    map.retain(|_, (_, until)| *until > now);
    map.insert(session_id.to_string(), (lookup.clone(), now + ttl));
}

/// Drops a Session's cached answer; called when it is archived or deleted, and by a run that must
/// not trust an earlier preview.
pub fn forget(session_id: &str) {
    if let Some(map) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        map.remove(session_id);
    }
}

const QUERY: &str = "query($owner: String!, $name: String!, $branch: String!) { \
repository(owner: $owner, name: $name) { \
pullRequests(headRefName: $branch, states: [OPEN, MERGED], first: 10, \
orderBy: {field: UPDATED_AT, direction: DESC}) { \
nodes { number url state mergedAt headRepositoryOwner { login } } } } }";

#[derive(Deserialize)]
struct Data {
    repository: Option<Repository>,
}

#[derive(Deserialize)]
struct Repository {
    #[serde(rename = "pullRequests")]
    pull_requests: Nodes,
}

#[derive(Deserialize)]
struct Nodes {
    nodes: Vec<Option<PrNode>>,
}

#[derive(Deserialize)]
struct PrNode {
    number: u64,
    url: String,
    state: String,
    #[serde(rename = "mergedAt")]
    merged_at: Option<String>,
    /// `null` when the head fork's owner no longer exists.
    #[serde(rename = "headRepositoryOwner")]
    head_owner: Option<Owner>,
}

#[derive(Deserialize)]
struct Owner {
    login: Option<String>,
}

/// Redacted, length-capped gh error text, safe to log.
fn log_detail(message: &str) -> String {
    crate::omp::redact::redact_secrets(message)
        .chars()
        .take(300)
        .collect()
}

fn decide(nodes: &[&PrNode], repo_owner: &str, session_created_ms: i64) -> MergedLookup {
    if nodes.iter().any(|n| n.state == "OPEN") {
        return MergedLookup::NotMerged;
    }
    let mut newest: Option<(i64, &PrNode)> = None;
    for node in nodes.iter().filter(|n| n.state == "MERGED") {
        let Some(merged_ms) = node.merged_at.as_deref().and_then(parse_iso_ms) else {
            return MergedLookup::Unavailable;
        };
        if newest.is_none_or(|(best, _)| merged_ms > best) {
            newest = Some((merged_ms, node));
        }
    }
    let Some((merged_ms, node)) = newest else {
        return MergedLookup::NotMerged;
    };
    let own_head = node
        .head_owner
        .as_ref()
        .and_then(|o| o.login.as_deref())
        .is_some_and(|login| login.eq_ignore_ascii_case(repo_owner));
    if !own_head || merged_ms < session_created_ms {
        return MergedLookup::NotMerged;
    }
    let Some(merged_at) = node.merged_at.clone() else {
        return MergedLookup::Unavailable;
    };
    if node.url.len() > URL_MAX_CHARS || !node.url.starts_with("https://") {
        return MergedLookup::Unavailable;
    }
    MergedLookup::Merged {
        number: node.number,
        url: node.url.clone(),
        merged_at,
    }
}

/// Whether `branch` of the repository at `repo_path` was merged by its own pull request after the
/// Session was created. Every error is `Unavailable`; answers are cached per Session.
pub async fn merged_pr_for_branch(
    session_id: &str,
    repo_path: &Path,
    branch: &str,
    session_created_at: &str,
) -> MergedLookup {
    lookup_at(
        Instant::now(),
        session_id,
        repo_path,
        branch,
        session_created_at,
    )
    .await
}

/// `now` is injected so the cache edges are testable without sleeping.
async fn lookup_at(
    now: Instant,
    session_id: &str,
    repo_path: &Path,
    branch: &str,
    session_created_at: &str,
) -> MergedLookup {
    if let Some(hit) = cached_at(session_id, now) {
        return hit;
    }
    let lookup = lookup_uncached(session_id, repo_path, branch, session_created_at).await;
    store_at(session_id, &lookup, now);
    lookup
}

async fn lookup_uncached(
    session_id: &str,
    repo_path: &Path,
    branch: &str,
    session_created_at: &str,
) -> MergedLookup {
    let Some(created_ms) = parse_iso_ms(session_created_at) else {
        return MergedLookup::Unavailable;
    };
    // One guard per call, not around both: a queued delete would stall a nested read (#1157).
    let Ok(guard) = crate::fs::worktree_access::read_guard_bounded(session_id).await else {
        return MergedLookup::Unavailable;
    };
    let owner_repo = owner_repo_for(repo_path).await;
    drop(guard);
    let (owner, name) = match owner_repo {
        Ok(pair) => pair,
        Err(err) => {
            log::warn!(
                "merged PR lookup: {}: {}",
                err.code.as_str(),
                log_detail(&err.message)
            );
            return MergedLookup::Unavailable;
        }
    };
    let Ok(_guard) = crate::fs::worktree_access::read_guard_bounded(session_id).await else {
        return MergedLookup::Unavailable;
    };
    let data: Data = match gh_graphql(
        repo_path,
        QUERY,
        &[
            ("owner", GraphqlValue::Str(&owner)),
            ("name", GraphqlValue::Str(&name)),
            ("branch", GraphqlValue::Str(branch)),
        ],
    )
    .await
    {
        Ok(data) => data,
        Err(err) => {
            log::warn!(
                "merged PR lookup: {}: {}",
                err.code.as_str(),
                log_detail(&err.message)
            );
            return MergedLookup::Unavailable;
        }
    };
    let Some(repository) = data.repository else {
        return MergedLookup::Unavailable;
    };
    let nodes: Vec<&PrNode> = repository.pull_requests.nodes.iter().flatten().collect();
    decide(&nodes, &owner, created_ms)
}

#[cfg(test)]
#[path = "pr_merged.test.rs"]
mod tests;
