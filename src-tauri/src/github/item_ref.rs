// Item card lookup for `#123` / `owner/repo#123` references (#1155). One bounded `gh api` call per
// issue or pull request; a pull request adds one GraphQL call for its branches, checks and review
// state (#1864). `search_items` (#1789) backs the composer `#` picker: one bounded search of a
// single repository, plus an exact-number lookup when the query is digits, because GitHub's search
// cannot match a number prefix. `lookup_many` (#1947) batches the card lookups of one message.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::gh::{
    gh_graphql, gh_json, is_valid_owner_or_repo_segment, GhError, GhErrorCode, GraphqlValue,
};
use super::profile::fetch_avatar;

mod many;
pub use many::lookup_many;

/// GitHub numbers fit GraphQL's 32-bit `Int`; a larger value is never a real item.
const MAX_ITEM_NUMBER: u64 = i32::MAX as u64;

/// A validated `owner/repo`, so only GitHub's own name characters reach a `gh api` path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoSlug {
    owner: String,
    repo: String,
}

impl RepoSlug {
    pub fn parse(owner: &str, repo: &str) -> Result<Self, GhError> {
        // A leading `-` could be read as an option by anything downstream; GitHub names never need it.
        let bad = |s: &str| !is_valid_owner_or_repo_segment(s) || s.starts_with('-');
        if bad(owner) || bad(repo) {
            return Err(GhError::new(
                GhErrorCode::GithubFailed,
                "That is not a valid GitHub repository name.",
            ));
        }
        Ok(Self {
            owner: owner.to_string(),
            repo: repo.to_string(),
        })
    }

    fn api_path(&self, collection: &str, number: u64) -> String {
        format!("repos/{}/{}/{collection}/{number}", self.owner, self.repo)
    }

    fn display(&self) -> String {
        format!("{}/{}", self.owner, self.repo)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ItemKind {
    Issue,
    PullRequest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemState {
    Open,
    Closed,
    Merged,
}

/// Roll-up of a pull request's latest commit checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ChecksState {
    Passing,
    Failing,
    Pending,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReviewState {
    Approved,
    ChangesRequested,
    ReviewRequired,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemCard {
    pub owner_repo: String,
    pub number: u64,
    pub kind: ItemKind,
    pub title: String,
    pub state: ItemState,
    pub draft: bool,
    pub url: String,
    pub created_at: String,
    pub author_login: String,
    /// A validated `data:` URL: the CSP only allows `'self' data:` images.
    pub avatar_data_url: Option<String>,
    pub labels: Vec<String>,
    pub base_ref: Option<String>,
    pub head_ref: Option<String>,
    /// Pull requests only; null when the latest commit has no checks.
    pub checks: Option<ChecksState>,
    /// Pull requests only; null when GitHub reports no review decision (none required or requested).
    pub review_state: Option<ReviewState>,
}

#[derive(Deserialize)]
struct RawUser {
    login: String,
    avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct RawLabel {
    name: String,
}

#[derive(Deserialize)]
struct RawItem {
    number: u64,
    title: String,
    state: String,
    html_url: String,
    created_at: String,
    user: Option<RawUser>,
    #[serde(default)]
    labels: Vec<RawLabel>,
    pull_request: Option<serde_json::Value>,
}

/// The pull request half of the card, from one GraphQL call (the REST `pulls` endpoint has neither
/// the review decision nor the checks roll-up).
const PULL_QUERY: &str = "query($owner: String!, $name: String!, $number: Int!) { \
repository(owner: $owner, name: $name) { pullRequest(number: $number) { \
merged isDraft baseRefName headRefName reviewDecision \
commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } }";

#[derive(Deserialize)]
struct PullData {
    repository: Option<PullRepository>,
}

#[derive(Deserialize)]
struct PullRepository {
    #[serde(rename = "pullRequest")]
    pull_request: Option<RawPull>,
}

#[derive(Deserialize)]
struct RawPull {
    merged: bool,
    #[serde(rename = "isDraft")]
    draft: bool,
    #[serde(rename = "baseRefName")]
    base: String,
    #[serde(rename = "headRefName")]
    head: String,
    #[serde(rename = "reviewDecision")]
    review_decision: Option<String>,
    commits: RawCommits,
}

#[derive(Deserialize)]
struct RawCommits {
    nodes: Vec<Option<RawCommitNode>>,
}

#[derive(Deserialize)]
struct RawCommitNode {
    commit: RawCommit,
}

#[derive(Deserialize)]
struct RawCommit {
    #[serde(rename = "statusCheckRollup")]
    rollup: Option<RawRollup>,
}

#[derive(Deserialize)]
struct RawRollup {
    state: String,
}

/// GitHub's own limits are far higher; this bounds the card, which is a glance, not a label list.
const MAX_CARD_LABELS: usize = 20;
/// GitHub caps a label name at 50 characters.
const MAX_LABEL_CHARS: usize = 50;

fn label_names(raw: Vec<RawLabel>) -> Vec<String> {
    raw.into_iter()
        .take(MAX_CARD_LABELS)
        .map(|label| label.name.chars().take(MAX_LABEL_CHARS).collect())
        .collect()
}

fn checks_of(pull: &RawPull) -> Option<ChecksState> {
    let rollup = pull
        .commits
        .nodes
        .iter()
        .flatten()
        .next()?
        .commit
        .rollup
        .as_ref()?;
    match rollup.state.as_str() {
        "SUCCESS" => Some(ChecksState::Passing),
        "FAILURE" | "ERROR" => Some(ChecksState::Failing),
        "PENDING" | "EXPECTED" => Some(ChecksState::Pending),
        _ => None,
    }
}

fn review_state_of(pull: &RawPull) -> Option<ReviewState> {
    match pull.review_decision.as_deref()? {
        "APPROVED" => Some(ReviewState::Approved),
        "CHANGES_REQUESTED" => Some(ReviewState::ChangesRequested),
        "REVIEW_REQUIRED" => Some(ReviewState::ReviewRequired),
        _ => None,
    }
}

fn state_of(raw_state: &str, merged: bool) -> ItemState {
    if merged {
        ItemState::Merged
    } else if raw_state == "open" {
        ItemState::Open
    } else {
        ItemState::Closed
    }
}

/// GitHub redirects a renamed repository, so the URL is only required to be an item URL on github.com.
fn is_github_item_url(url: &str, number: u64) -> bool {
    url.strip_prefix("https://github.com/")
        .is_some_and(|rest| rest.ends_with(&format!("/{number}")))
}

/// Whether GitHub's answer is the item that was asked for (renames redirect, so the repo name is not compared).
fn reference_matches(returned_number: u64, html_url: &str, number: u64) -> bool {
    returned_number == number && is_github_item_url(html_url, number)
}

pub fn valid_item_number(number: u64) -> bool {
    number > 0 && number <= MAX_ITEM_NUMBER
}

/// Looks one item up. `cwd` is any local clone (the Session's Project) so `gh` has its usual auth
/// context; the repository queried is `slug`, which may differ from it.
pub async fn lookup_item(cwd: &Path, slug: &RepoSlug, number: u64) -> Result<ItemCard, GhError> {
    if !valid_item_number(number) {
        return Err(GhError::new(
            GhErrorCode::GithubFailed,
            "That is not a valid issue or pull request number.",
        ));
    }
    // The issues endpoint answers for both kinds; `pull_request` marks which one it was.
    let issue_path = slug.api_path("issues", number);
    let raw: RawItem = gh_json(cwd, &["api", &issue_path]).await?;
    if !reference_matches(raw.number, &raw.html_url, number) {
        return Err(GhError::new(
            GhErrorCode::GithubFailed,
            "GitHub returned an item that does not match the reference.",
        ));
    }
    let pull: Option<RawPull> = if raw.pull_request.is_some() {
        Some(lookup_pull(cwd, slug, number).await?)
    } else {
        None
    };
    let avatar_data_url = match raw
        .user
        .as_ref()
        .and_then(|user| user.avatar_url.as_deref())
    {
        Some(url) => fetch_avatar(url).await.ok(),
        None => None,
    };
    Ok(build_card(slug, number, raw, pull, avatar_data_url))
}

async fn lookup_pull(cwd: &Path, slug: &RepoSlug, number: u64) -> Result<RawPull, GhError> {
    let data: PullData = gh_graphql(
        cwd,
        PULL_QUERY,
        &[
            ("owner", GraphqlValue::Str(&slug.owner)),
            ("name", GraphqlValue::Str(&slug.repo)),
            ("number", GraphqlValue::Int(number as i64)),
        ],
    )
    .await?;
    data.repository
        .and_then(|repository| repository.pull_request)
        .ok_or_else(|| {
            GhError::new(
                GhErrorCode::GithubFailed,
                "GitHub returned no pull request for the reference.",
            )
        })
}

fn build_card(
    slug: &RepoSlug,
    number: u64,
    raw: RawItem,
    pull: Option<RawPull>,
    avatar_data_url: Option<String>,
) -> ItemCard {
    let author_login = raw.user.map(|user| user.login).unwrap_or_default();
    ItemCard {
        owner_repo: slug.display(),
        number,
        kind: if pull.is_some() {
            ItemKind::PullRequest
        } else {
            ItemKind::Issue
        },
        title: raw.title,
        state: state_of(&raw.state, pull.as_ref().is_some_and(|p| p.merged)),
        draft: pull.as_ref().is_some_and(|p| p.draft),
        url: raw.html_url,
        created_at: raw.created_at,
        author_login,
        avatar_data_url,
        labels: label_names(raw.labels),
        checks: pull.as_ref().and_then(checks_of),
        review_state: pull.as_ref().and_then(review_state_of),
        base_ref: pull.as_ref().map(|p| p.base.clone()),
        head_ref: pull.map(|p| p.head),
    }
}

/// The picker lists at most this many rows (grill outcome: top 10, no paging).
pub const MAX_SEARCH_RESULTS: usize = 10;
/// Longer than any title word worth typing; bounds what reaches `gh`.
const MAX_QUERY_CHARS: usize = 64;

/// One picker row: just enough to choose an item and insert `#<number> `.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemSummary {
    pub number: u64,
    pub kind: ItemKind,
    pub title: String,
    pub state: ItemState,
    pub draft: bool,
}

#[derive(Deserialize)]
struct RawMergeMarker {
    merged_at: Option<String>,
}

/// Shared by `search/issues` rows and the single `issues/<n>` payload; both carry `pull_request.merged_at`.
#[derive(Deserialize)]
struct RawSearchItem {
    number: u64,
    title: String,
    state: String,
    draft: Option<bool>,
    pull_request: Option<RawMergeMarker>,
}

#[derive(Deserialize)]
struct RawSearchPage {
    items: Vec<RawSearchItem>,
}

/// Reduces typed text to one plain term. Anything that could be a search qualifier, operator or a
/// second repository (`repo:`, `is:`, `-term`, quotes, spaces) is dropped, so the search can only
/// ever look at `slug`.
fn sanitize_query(text: &str) -> String {
    let word = text.split_whitespace().next().unwrap_or("");
    let kept: String = word
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .take(MAX_QUERY_CHARS)
        .collect();
    // A leading `-` negates a term, and lower case keeps `AND`/`OR`/`NOT` from acting as operators.
    kept.trim_start_matches('-').to_ascii_lowercase()
}

/// The `q` for `search/issues`: titles of open and closed items for a term, open items otherwise.
fn search_query(slug: &RepoSlug, term: &str) -> String {
    if term.is_empty() {
        format!("repo:{} is:open", slug.display())
    } else {
        format!("repo:{} in:title {term}", slug.display())
    }
}

fn summarise(raw: RawSearchItem) -> ItemSummary {
    let merged = raw
        .pull_request
        .as_ref()
        .is_some_and(|p| p.merged_at.is_some());
    ItemSummary {
        number: raw.number,
        kind: if raw.pull_request.is_some() {
            ItemKind::PullRequest
        } else {
            ItemKind::Issue
        },
        title: raw.title,
        state: state_of(&raw.state, merged),
        draft: raw.draft.unwrap_or(false),
    }
}

/// Puts the exact-number match first, drops its duplicate from the search rows, and caps the list.
fn merge_results(exact: Option<ItemSummary>, found: Vec<ItemSummary>) -> Vec<ItemSummary> {
    let mut rows: Vec<ItemSummary> = Vec::with_capacity(MAX_SEARCH_RESULTS);
    if let Some(item) = exact {
        rows.push(item);
    }
    for item in found {
        if rows.iter().all(|row| row.number != item.number) {
            rows.push(item);
        }
    }
    rows.truncate(MAX_SEARCH_RESULTS);
    rows
}

/// `gh api` arguments for one search; only an empty term asks for the most recently updated open items.
fn search_args(slug: &RepoSlug, term: &str) -> Vec<String> {
    let mut args: Vec<String> = ["api", "--method", "GET", "search/issues", "-f"]
        .map(String::from)
        .into();
    args.push(format!("q={}", search_query(slug, term)));
    args.push("-f".to_string());
    args.push(format!("per_page={MAX_SEARCH_RESULTS}"));
    if term.is_empty() {
        args.extend(["-f", "sort=updated", "-f", "order=desc"].map(String::from));
    }
    args
}

/// A digits-only term names an item directly; GitHub's search cannot match a number prefix.
fn exact_number(term: &str) -> Option<u64> {
    term.parse::<u64>().ok().filter(|&n| valid_item_number(n))
}

/// Searches issues and pull requests of `slug` only. `cwd` is any local clone, for `gh`'s auth context.
pub async fn search_items(
    cwd: &Path,
    slug: &RepoSlug,
    text: &str,
) -> Result<Vec<ItemSummary>, GhError> {
    let term = sanitize_query(text);
    let args = search_args(slug, &term);
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    // The exact item is best effort: a number that is not an item (404) just means no pinned row.
    let exact_path = exact_number(&term).map(|n| slug.api_path("issues", n));
    let exact_future = async {
        match &exact_path {
            Some(path) => gh_json::<RawSearchItem>(cwd, &["api", path.as_str()])
                .await
                .ok(),
            None => None,
        }
    };
    let (page, exact) = tokio::join!(gh_json::<RawSearchPage>(cwd, &arg_refs), exact_future);
    let found = page?.items.into_iter().map(summarise).collect();
    Ok(merge_results(exact.map(summarise), found))
}

#[cfg(test)]
#[path = "item_ref_tests.rs"]
mod tests;
