// Tests for `pullRequests.listAcross`: the account lookup runs beside project resolution and the
// search without changing its rows, their order or its errors, and the List cache only ever sees
// an account `gh` named.

use super::*;
use crate::github::gh_fake::{self, FakeGhGuard};
use crate::ipc::list_test_support::{
    cache_file_appears, cache_file_stays_absent, is_auth_status, state_with_projects, Account,
};
use serde_json::json;
use std::cell::Cell;
use std::rc::Rc;

const PROJECTS: [(&str, &str); 3] = [
    ("repo-a", "https://github.com/acme/alpha.git"),
    ("repo-b", "https://github.com/acme/beta.git"),
    ("repo-c", "https://github.com/acme/gamma.git"),
];

fn entry(slug: &str, number: u64, updated_at: &str) -> Value {
    json!({
        "number": number, "title": format!("{slug}#{number}"), "state": "OPEN", "isDraft": false,
        "author": { "login": "me" }, "updatedAt": updated_at,
        "repository": { "nameWithOwner": slug }
    })
}

/// Answers `gh auth status` per `account(n)` for the n-th ask, the rate-limit probe as healthy and
/// the search with `search`; `None` makes the search fail.
fn install_fake(
    account: impl Fn(usize) -> Account + 'static,
    search: Option<Value>,
) -> FakeGhGuard {
    let asked = Rc::new(Cell::new(0));
    gh_fake::install(move |args| {
        if is_auth_status(args) {
            asked.set(asked.get() + 1);
            return account(asked.get()).reply();
        }
        match args.first().map(String::as_str) {
            Some("api") => gh_fake::success(
                json!({ "resources": { "search": { "remaining": 30 } } }).to_string(),
            ),
            Some("search") => match &search {
                Some(rows) => gh_fake::success(rows.to_string()),
                None => gh_fake::failure("gh: HTTP 502"),
            },
            _ => gh_fake::failure(format!("unscripted gh call: {args:?}")),
        }
    })
}

fn rows() -> Value {
    json!([
        entry("acme/alpha", 2, "2026-11-03T00:00:00Z"),
        entry("acme/gamma", 3, "2026-11-02T00:00:00Z"),
        entry("acme/alpha", 1, "2026-11-01T00:00:00Z"),
    ])
}

fn args_for(ids: &[&str]) -> Vec<Value> {
    vec![
        json!("all"),
        json!("open"),
        json!(ids),
        Value::Null,
        json!(50),
    ]
}

fn all_ids() -> Vec<&'static str> {
    PROJECTS.iter().map(|(id, _)| *id).collect()
}

fn numbers(result: &Value) -> Vec<u64> {
    result["items"]
        .as_array()
        .expect("items array")
        .iter()
        .map(|row| row["number"].as_u64().expect("number"))
        .collect()
}

#[tokio::test]
async fn should_list_the_same_rows_in_the_same_order_whatever_the_account_lookup_does() {
    let state = state_with_projects("across-same-rows", &PROJECTS).await;
    // An id that is no longer registered is skipped, not failed.
    let mut ids = all_ids();
    ids.push("repo-gone");
    let mut seen: Vec<(Value, Value, Value)> = Vec::new();
    for account in [
        Account::Active("me"),
        Account::NoAccounts,
        Account::Fails,
        Account::Panics,
    ] {
        let _guard = install_fake(move |_| account, Some(rows()));
        let result = pull_requests_list_across(state.clone(), args_for(&ids))
            .await
            .expect("the list loads");
        // `gh`'s order is kept, and each row belongs to the first Project on its remote.
        assert_eq!(numbers(&result), vec![2, 3, 1]);
        assert_eq!(result["items"][0]["repositoryId"], "repo-a");
        assert_eq!(result["items"][1]["repositoryId"], "repo-c");
        assert_eq!(result["skipped"][0]["repositoryId"], "repo-gone");
        assert_eq!(result["skipped"].as_array().map(Vec::len), Some(1));
        seen.push((
            result["items"].clone(),
            result["hasMore"].clone(),
            result["skipped"].clone(),
        ));
    }
    assert!(seen.windows(2).all(|pair| pair[0] == pair[1]));
}

#[tokio::test]
async fn should_give_the_same_error_when_the_search_fails_whatever_the_account_lookup_does() {
    let state = state_with_projects("across-search-error", &PROJECTS).await;
    let mut errors: Vec<(String, String)> = Vec::new();
    for account in [Account::Active("me"), Account::Fails, Account::Panics] {
        let _guard = install_fake(move |_| account, None);
        let err = pull_requests_list_across(state.clone(), args_for(&all_ids()))
            .await
            .expect_err("a failed search is an error");
        errors.push((err.code.to_string(), err.message));
    }
    assert!(errors.windows(2).all(|pair| pair[0] == pair[1]));
}

#[tokio::test]
async fn should_keep_the_argument_error_when_the_account_lookup_fails() {
    let state = state_with_projects("across-bad-args", &PROJECTS).await;
    let _guard = install_fake(|_| Account::Fails, Some(rows()));
    let err = pull_requests_list_across(state, vec![json!("nonsense")])
        .await
        .expect_err("bad arguments are refused");
    assert_eq!(err.code, "invalid-argument");
}

#[tokio::test]
async fn should_read_and_write_no_cache_when_gh_cannot_name_the_account() {
    for account in [Account::NoAccounts, Account::Fails, Account::Panics] {
        let state = state_with_projects("across-no-account", &PROJECTS).await;
        let _guard = install_fake(move |_| account, Some(rows()));
        let result = pull_requests_list_across(state.clone(), args_for(&all_ids()))
            .await
            .expect("the list loads");
        assert_eq!(numbers(&result), vec![2, 3, 1]);
        assert!(cache_file_stays_absent(&state).await);
    }
}

#[tokio::test]
async fn should_write_the_cache_for_the_account_that_listed_the_rows() {
    let state = state_with_projects("across-cache-written", &PROJECTS).await;
    let _guard = install_fake(|_| Account::Active("me"), Some(rows()));
    // A concurrent `clear` elsewhere can void one write-behind, so a second try is allowed.
    let mut written = false;
    for _ in 0..3 {
        pull_requests_list_across(state.clone(), args_for(&all_ids()))
            .await
            .expect("the list loads");
        if cache_file_appears(&state).await {
            written = true;
            break;
        }
    }
    assert!(written, "the default list is cached for a named account");
}

#[tokio::test]
async fn should_drop_the_cache_write_when_the_active_account_changed_after_the_lookup() {
    let state = state_with_projects("across-account-changed", &PROJECTS).await;
    // The first ask is the lookup that goes with the fetch; the write-behind asks again.
    let _guard = install_fake(
        |n| Account::Active(if n == 1 { "me" } else { "someone-else" }),
        Some(rows()),
    );
    pull_requests_list_across(state.clone(), args_for(&all_ids()))
        .await
        .expect("the list loads");
    assert!(cache_file_stays_absent(&state).await);
}
