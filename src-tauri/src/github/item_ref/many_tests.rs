// Tests for `many.rs`; `gh` is replaced by the thread-local fake, so the real response handling runs.

use std::cell::RefCell;
use std::rc::Rc;

use serde_json::{json, Value};

use super::*;
use crate::github::gh::GhRawResult;
use crate::github::gh_fake::{self, FakeGhGuard};

type Calls = Rc<RefCell<Vec<Vec<String>>>>;

fn fake_gh(reply: GhRawResult) -> (FakeGhGuard, Calls) {
    let calls: Calls = Rc::default();
    let seen = calls.clone();
    let guard = gh_fake::install(move |args| {
        seen.borrow_mut().push(args.to_vec());
        GhRawResult {
            stdout: reply.stdout.clone(),
            stderr: reply.stderr.clone(),
            code: reply.code,
            timed_out: reply.timed_out,
        }
    });
    (guard, calls)
}

fn answer(repository: Value) -> GhRawResult {
    gh_fake::success(json!({ "data": { "repository": repository } }).to_string())
}

/// `gh api` exits non-zero when the response has `errors`, but still prints the data beside them.
fn answer_with_errors(repository: Value) -> GhRawResult {
    GhRawResult {
        stdout: json!({
            "data": { "repository": repository },
            "errors": [{ "message": "Could not resolve to an issue or pull request" }]
        })
        .to_string(),
        stderr: "gh: Could not resolve to an issue or pull request".to_string(),
        code: 1,
        timed_out: false,
    }
}

fn issue_node(number: u64) -> Value {
    json!({
        "__typename": "Issue", "number": number, "title": format!("Issue {number}"),
        "state": "OPEN", "url": format!("https://github.com/a/b/issues/{number}"),
        "createdAt": "2026-11-01T00:00:00Z", "author": { "login": "ann", "avatarUrl": null },
        "labels": { "nodes": [{ "name": "bug" }] }
    })
}

fn pull_node(number: u64) -> Value {
    json!({
        "__typename": "PullRequest", "number": number, "title": format!("Pull {number}"),
        "pullState": "MERGED", "url": format!("https://github.com/a/b/pull/{number}"),
        "createdAt": "2026-11-02T00:00:00Z", "author": { "login": "bo", "avatarUrl": null },
        "labels": { "nodes": [] }, "merged": true, "isDraft": false,
        "baseRefName": "main", "headRefName": "feat/x", "reviewDecision": "APPROVED",
        "commits": { "nodes": [{ "commit": { "statusCheckRollup": { "state": "SUCCESS" } } }] }
    })
}

fn slug() -> RepoSlug {
    RepoSlug::parse("a", "b").unwrap()
}

async fn lookup(numbers: &[u64]) -> Result<Vec<Option<Value>>, GhError> {
    let cards = lookup_many(Path::new("."), &slug(), numbers).await?;
    Ok(cards
        .into_iter()
        .map(|card| card.map(|card| serde_json::to_value(card).unwrap()))
        .collect())
}

#[tokio::test]
async fn cards_come_back_in_input_order_from_one_gh_call() {
    let (_gh, calls) = fake_gh(answer(json!({ "i0": issue_node(12), "i1": pull_node(7) })));

    let cards = lookup(&[12, 7]).await.unwrap();

    let issue = cards[0].as_ref().expect("the issue");
    assert_eq!(issue["kind"], "issue");
    assert_eq!(issue["number"], 12);
    assert_eq!(issue["state"], "open");
    assert_eq!(issue["ownerRepo"], "a/b");
    assert_eq!(issue["labels"], json!(["bug"]));
    assert_eq!(issue["authorLogin"], "ann");
    let pull = cards[1].as_ref().expect("the pull request");
    assert_eq!(pull["kind"], "pull-request");
    assert_eq!(pull["state"], "merged");
    assert_eq!(pull["checks"], "passing");
    assert_eq!(pull["reviewState"], "approved");
    assert_eq!(pull["baseRef"], "main");
    assert_eq!(pull["headRef"], "feat/x");
    let calls = calls.borrow();
    assert_eq!(calls.len(), 1, "one gh spawn for the whole batch");
    let wants = |pair: [&str; 2]| calls[0].windows(2).any(|w| w == pair);
    assert!(wants(["-f", "owner=a"]) && wants(["-f", "name=b"]));
    assert!(wants(["-F", "n0=12"]) && wants(["-F", "n1=7"]));
}

#[tokio::test]
async fn an_alias_github_could_not_resolve_leaves_only_that_entry_null() {
    let nodes = json!({ "i0": issue_node(1), "i1": null, "i2": pull_node(3) });
    for reply in [answer_with_errors(nodes.clone()), answer(nodes)] {
        let (_gh, _calls) = fake_gh(reply);

        let cards = lookup(&[1, 2, 3]).await.unwrap();

        assert_eq!(cards[0].as_ref().unwrap()["number"], 1);
        assert!(cards[1].is_none());
        assert_eq!(cards[2].as_ref().unwrap()["number"], 3);
    }
}

#[tokio::test]
async fn a_node_that_is_not_the_item_asked_for_is_null_and_spares_its_siblings() {
    let (_gh, _calls) = fake_gh(answer(json!({
        "i0": issue_node(99),
        "i1": { "__typename": "Issue", "number": 2, "title": "t", "state": "OPEN",
                "url": "https://evil.example/a/b/issues/2", "createdAt": "2026-11-01T00:00:00Z",
                "author": null, "labels": { "nodes": [] } },
        "i2": { "__typename": "Discussion", "number": 3, "title": "t", "state": "OPEN",
                "url": "https://github.com/a/b/discussions/3", "createdAt": "2026-11-01T00:00:00Z",
                "author": null, "labels": { "nodes": [] } },
        "i3": { "__typename": "Issue", "number": 4 },
        "i4": issue_node(5)
    })));

    let cards = lookup(&[1, 2, 3, 4, 5]).await.unwrap();

    assert!(cards[..4].iter().all(Option::is_none));
    assert_eq!(cards[4].as_ref().unwrap()["number"], 5);
}

#[tokio::test]
async fn a_missing_repository_nulls_every_entry_without_failing() {
    let (_gh, _calls) = fake_gh(answer(Value::Null));

    let cards = lookup(&[1, 2]).await.unwrap();

    assert!(cards.iter().all(Option::is_none));
    assert_eq!(cards.len(), 2);
}

#[tokio::test]
async fn a_card_survives_a_missing_author_and_an_avatar_that_cannot_be_fetched() {
    let mut off_host = issue_node(1);
    off_host["author"] = json!({ "login": "ann", "avatarUrl": "https://evil.example/a.png" });
    let mut no_author = issue_node(2);
    no_author["author"] = Value::Null;
    let (_gh, _calls) = fake_gh(answer(json!({ "i0": off_host, "i1": no_author })));

    let cards = lookup(&[1, 2]).await.unwrap();

    let first = cards[0].as_ref().unwrap();
    assert_eq!(first["authorLogin"], "ann");
    assert!(first["avatarDataUrl"].is_null());
    let second = cards[1].as_ref().unwrap();
    assert_eq!(second["authorLogin"], "");
    assert!(second["avatarDataUrl"].is_null());
}

#[tokio::test]
async fn numbers_github_cannot_have_are_refused_before_any_gh_call() {
    let (_gh, calls) = fake_gh(answer(json!({})));

    let lists: [&[u64]; 4] = [&[], &[0], &[1, i32::MAX as u64 + 1], &[u64::MAX]];
    for numbers in lists {
        assert!(lookup(numbers).await.is_err(), "{numbers:?}");
    }

    assert!(calls.borrow().is_empty());
}

#[tokio::test]
async fn the_largest_github_number_is_looked_up() {
    let (_gh, _calls) = fake_gh(answer(json!({ "i0": issue_node(i32::MAX as u64) })));

    let cards = lookup(&[i32::MAX as u64]).await.unwrap();

    assert_eq!(cards[0].as_ref().unwrap()["number"], i32::MAX);
}

#[tokio::test]
async fn a_call_that_fails_as_a_whole_is_an_error_not_a_list_of_nulls() {
    let (_gh, _calls) = fake_gh(gh_fake::failure("gh: HTTP 502"));
    assert!(lookup(&[1]).await.is_err());

    let no_data = gh_fake::success(
        json!({ "data": null, "errors": [{ "message": "Bad credentials" }] }).to_string(),
    );
    let (_gh, _calls) = fake_gh(no_data);
    let error = lookup(&[1]).await.unwrap_err();
    assert!(
        error.message.contains("Bad credentials"),
        "{}",
        error.message
    );
}
