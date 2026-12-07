// `itemRefs.lookupMany` (#1947): the cards of several references of one repository from a single
// aliased GraphQL call, so a message full of `#123` links costs one `gh` spawn, not one per link.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde::Deserialize;
use serde_json::Value;
use tokio::task::JoinSet;

use super::{
    build_card, reference_matches, valid_item_number, ItemCard, RawItem, RawLabel, RawPull,
    RawUser, RepoSlug,
};
use crate::github::gh::{gh_graphql_partial, GhError, GhErrorCode, GraphqlValue};
use crate::github::profile::fetch_avatar;

/// `state` exists on both types with different enums, which GraphQL refuses to merge, so the pull
/// request half asks for it as `pullState`. Labels are bounded like `MAX_CARD_LABELS`.
const NODE_FIELDS: &str = "__typename \
... on Issue { number title state url createdAt author { login avatarUrl } \
labels(first: 20) { nodes { name } } } \
... on PullRequest { number title pullState: state url createdAt author { login avatarUrl } \
labels(first: 20) { nodes { name } } merged isDraft baseRefName headRefName reviewDecision \
commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }";

/// Numbers travel as variables, never inside the query text.
fn build_query(count: usize) -> String {
    let declarations: String = (0..count).map(|i| format!(", $n{i}: Int!")).collect();
    let fields: String = (0..count)
        .map(|i| format!(" i{i}: issueOrPullRequest(number: $n{i}) {{ {NODE_FIELDS} }}"))
        .collect();
    format!(
        "query($owner: String!, $name: String!{declarations}) \
{{ repository(owner: $owner, name: $name) {{{fields} }} }}"
    )
}

#[derive(Deserialize)]
struct ManyData {
    repository: Option<HashMap<String, Option<Value>>>,
}

#[derive(Deserialize)]
struct NodeAuthor {
    login: String,
    #[serde(rename = "avatarUrl")]
    avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct NodeLabels {
    nodes: Vec<Option<RawLabel>>,
}

/// What an issue and a pull request node share; the pull request extras are read as `RawPull`.
#[derive(Deserialize)]
struct NodeCommon {
    #[serde(rename = "__typename")]
    typename: String,
    number: u64,
    title: String,
    state: Option<String>,
    #[serde(rename = "pullState")]
    pull_state: Option<String>,
    url: String,
    #[serde(rename = "createdAt")]
    created_at: String,
    author: Option<NodeAuthor>,
    labels: NodeLabels,
}

/// `None` for anything that is not the item asked for, so one odd node never fails the batch.
fn parse_node(number: u64, node: &Value) -> Option<(RawItem, Option<RawPull>)> {
    let common = NodeCommon::deserialize(node).ok()?;
    if !reference_matches(common.number, &common.url, number) {
        return None;
    }
    let pull = match common.typename.as_str() {
        "PullRequest" => Some(RawPull::deserialize(node).ok()?),
        "Issue" => None,
        _ => return None,
    };
    let state = common.pull_state.or(common.state)?.to_ascii_lowercase();
    let raw = RawItem {
        number: common.number,
        title: common.title,
        state,
        html_url: common.url,
        created_at: common.created_at,
        user: common.author.map(|author| RawUser {
            login: author.login,
            avatar_url: author.avatar_url,
        }),
        labels: common.labels.nodes.into_iter().flatten().collect(),
        pull_request: None,
    };
    Some((raw, pull))
}

/// One fetch per distinct URL: a batch of a person's own pull requests shares one avatar.
async fn fetch_avatars(urls: impl Iterator<Item = String>) -> HashMap<String, Option<String>> {
    let distinct: HashSet<String> = urls.collect();
    let mut fetches = JoinSet::new();
    for url in distinct {
        fetches.spawn(async move {
            let data_url = fetch_avatar(&url).await.ok();
            (url, data_url)
        });
    }
    let mut avatars = HashMap::new();
    while let Some(done) = fetches.join_next().await {
        if let Ok((url, data_url)) = done {
            avatars.insert(url, data_url);
        }
    }
    avatars
}

/// Cards for `numbers` of `slug`, in input order; `None` where an item is missing or not the item
/// asked for. Fails as a whole only when the call itself fails.
pub async fn lookup_many(
    cwd: &Path,
    slug: &RepoSlug,
    numbers: &[u64],
) -> Result<Vec<Option<ItemCard>>, GhError> {
    if numbers.is_empty() || !numbers.iter().all(|&n| valid_item_number(n)) {
        return Err(GhError::new(
            GhErrorCode::GithubFailed,
            "That is not a valid issue or pull request number.",
        ));
    }
    let query = build_query(numbers.len());
    let keys: Vec<String> = (0..numbers.len()).map(|i| format!("n{i}")).collect();
    let mut variables = vec![
        ("owner", GraphqlValue::Str(&slug.owner)),
        ("name", GraphqlValue::Str(&slug.repo)),
    ];
    variables.extend(
        keys.iter()
            .zip(numbers)
            .map(|(key, &number)| (key.as_str(), GraphqlValue::Int(number as i64))),
    );
    let data: ManyData = gh_graphql_partial(cwd, &query, &variables).await?;
    let mut nodes = data.repository.unwrap_or_default();
    let parsed: Vec<Option<(RawItem, Option<RawPull>)>> = numbers
        .iter()
        .enumerate()
        .map(|(i, &number)| {
            let node = nodes.remove(&format!("i{i}")).flatten()?;
            parse_node(number, &node)
        })
        .collect();
    let avatars = fetch_avatars(
        parsed
            .iter()
            .flatten()
            .filter_map(|(raw, _)| raw.user.as_ref()?.avatar_url.clone()),
    )
    .await;
    Ok(numbers
        .iter()
        .zip(parsed)
        .map(|(&number, item)| {
            let (raw, pull) = item?;
            let avatar = raw
                .user
                .as_ref()
                .and_then(|user| user.avatar_url.as_ref())
                .and_then(|url| avatars.get(url).cloned().flatten());
            Some(build_card(slug, number, raw, pull, avatar))
        })
        .collect())
}

#[cfg(test)]
#[path = "many_tests.rs"]
mod tests;
