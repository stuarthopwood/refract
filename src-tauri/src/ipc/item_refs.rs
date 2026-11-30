// `itemRefs.lookup` (#1155): the Item card behind a `#123` / `owner/repo#123` hover. The Project only
// supplies the clone `gh` runs in and the default repository for a bare `#123`.
// `itemRefs.lookupMany` (#1947): the cards of up to 20 references of one chat message in one go.
// `itemRefs.search` (#1789): the composer `#` picker's rows, always for the Project's own repository.

use std::sync::Mutex;

use serde_json::Value;
use tokio::sync::oneshot;

use crate::github::gh::{owner_repo_for, GhError, GhErrorCode};
use crate::github::item_ref::{
    lookup_item, lookup_many, search_items, valid_item_number, RepoSlug,
};

use super::pull_requests::{map_gh_error, repo_path_for};
use super::{arg_str, invalid_argument, Dispatcher, HandlerFuture};

pub fn register(d: &mut Dispatcher) {
    d.register("itemRefs.lookup", item_refs_lookup);
    d.register("itemRefs.lookupMany", item_refs_lookup_many);
    d.register("itemRefs.search", item_refs_search);
}

fn item_refs_lookup(state: super::AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const USAGE: &str =
            "itemRefs.lookup expects (repositoryId, owner | null, repo | null, number)";
        let repository_id = arg_str(&args, 0).ok_or_else(|| invalid_argument(USAGE))?;
        let number = args
            .get(3)
            .and_then(Value::as_u64)
            .filter(|&n| valid_item_number(n))
            .ok_or_else(|| invalid_argument(USAGE))?;
        let (repo_path, _) = repo_path_for(&state, repository_id).await?;
        let slug = match (arg_str(&args, 1), arg_str(&args, 2)) {
            (Some(owner), Some(repo)) => RepoSlug::parse(owner, repo).map_err(map_gh_error)?,
            (None, None) => {
                let (owner, repo) = owner_repo_for(&repo_path).await.map_err(map_gh_error)?;
                RepoSlug::parse(&owner, &repo).map_err(map_gh_error)?
            }
            _ => return Err(invalid_argument(USAGE)),
        };
        let card = lookup_item(&repo_path, &slug, number)
            .await
            .map_err(map_gh_error)?;
        Ok(serde_json::to_value(card).expect("item card is always JSON-serialisable"))
    })
}

/// One message's references; more than this keep their lookup-on-hover.
const MAX_LOOKUP_MANY: usize = 20;

/// `(owner and repo, or none for the Project's own repository, number)`; `None` for a malformed entry.
fn parse_many_ref(entry: &Value) -> Option<(Option<(&str, &str)>, u64)> {
    let number = entry
        .get("number")
        .and_then(Value::as_u64)
        .filter(|&n| valid_item_number(n))?;
    let name = |key: &str| entry.get(key).filter(|v| !v.is_null()).map(Value::as_str);
    match (name("owner"), name("repo")) {
        (None, None) => Some((None, number)),
        (Some(Some(owner)), Some(Some(repo))) => Some((Some((owner, repo)), number)),
        _ => None,
    }
}

fn item_refs_lookup_many(state: super::AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const USAGE: &str =
            "itemRefs.lookupMany expects (repositoryId, 1 to 20 of { owner | null, repo | null, number })";
        let repository_id = arg_str(&args, 0).ok_or_else(|| invalid_argument(USAGE))?;
        let entries = args
            .get(1)
            .and_then(Value::as_array)
            .filter(|entries| (1..=MAX_LOOKUP_MANY).contains(&entries.len()))
            .ok_or_else(|| invalid_argument(USAGE))?;
        let wanted = entries
            .iter()
            .map(|entry| parse_many_ref(entry).ok_or_else(|| invalid_argument(USAGE)))
            .collect::<Result<Vec<_>, _>>()?;
        let (repo_path, _) = repo_path_for(&state, repository_id).await?;
        // One `gh` call per repository, in first-seen order; an unresolvable name or origin leaves that entry null.
        let mut groups: Vec<(RepoSlug, Vec<(usize, u64)>)> = Vec::new();
        for (index, (names, number)) in wanted.iter().enumerate() {
            let slug = match names {
                Some((owner, repo)) => match RepoSlug::parse(owner, repo) {
                    Ok(slug) => slug,
                    Err(_) => continue,
                },
                // `owner_repo_for` caches per clone, so a bare `#123` list resolves `origin` once.
                None => match owner_repo_for(&repo_path).await {
                    Ok((owner, repo)) => match RepoSlug::parse(&owner, &repo) {
                        Ok(slug) => slug,
                        Err(_) => continue,
                    },
                    Err(_) => continue,
                },
            };
            match groups.iter_mut().find(|(known, _)| *known == slug) {
                Some((_, members)) => members.push((index, *number)),
                None => groups.push((slug, vec![(index, *number)])),
            }
        }
        let mut cards = vec![Value::Null; wanted.len()];
        let mut first_error: Option<GhError> = None;
        let mut any_answered = false;
        for (slug, members) in &groups {
            let numbers: Vec<u64> = members.iter().map(|(_, number)| *number).collect();
            match lookup_many(&repo_path, slug, &numbers).await {
                Ok(found) => {
                    any_answered = true;
                    for ((index, _), card) in members.iter().zip(found) {
                        if let Some(card) = card {
                            cards[*index] = serde_json::to_value(card)
                                .expect("item card is always JSON-serialisable");
                        }
                    }
                }
                Err(error) => {
                    first_error.get_or_insert(error);
                }
            }
        }
        // Every call failing (offline, no `gh`) is an error; a partial failure leaves just those entries null.
        match first_error {
            Some(error) if !any_answered => Err(map_gh_error(error)),
            _ => Ok(Value::Array(cards)),
        }
    })
}

/// A typed query is a few characters; this stops a pasted blob crossing IPC before the backend trims it.
const MAX_SEARCH_ARG_CHARS: usize = 200;

/// Cancels the search in flight: storing a new sender drops the old one, which wakes its `select!`.
static SEARCH_CANCEL: Mutex<Option<oneshot::Sender<()>>> = Mutex::new(None);

fn item_refs_search(state: super::AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const USAGE: &str = "itemRefs.search expects (repositoryId, query)";
        let repository_id = arg_str(&args, 0).ok_or_else(|| invalid_argument(USAGE))?;
        let query = arg_str(&args, 1)
            .filter(|q| q.chars().count() <= MAX_SEARCH_ARG_CHARS)
            .ok_or_else(|| invalid_argument(USAGE))?;
        // Registered before any await so a slower older request cannot cancel a newer one.
        let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
        *SEARCH_CANCEL.lock().expect("search cancel mutex poisoned") = Some(cancel_tx);
        let superseded = || {
            map_gh_error(GhError::new(
                GhErrorCode::GithubFailed,
                "Search superseded by a newer one.",
            ))
        };
        // Dropping the losing future kills its `gh` child (kill_on_drop), so typing never stacks searches.
        let work = async {
            let (repo_path, _) = repo_path_for(&state, repository_id).await?;
            // Cached per clone, so only the first search of a Project runs `git remote`.
            let (owner, repo) = owner_repo_for(&repo_path).await.map_err(map_gh_error)?;
            let slug = RepoSlug::parse(&owner, &repo).map_err(map_gh_error)?;
            search_items(&repo_path, &slug, query)
                .await
                .map_err(map_gh_error)
        };
        let rows = tokio::select! {
            found = work => found?,
            _ = &mut cancel_rx => return Err(superseded()),
        };
        Ok(serde_json::to_value(rows).expect("item summaries are always JSON-serialisable"))
    })
}

#[cfg(test)]
#[path = "item_refs.test.rs"]
mod tests;
