// Tests for `issues.list`: the account lookup runs beside the listing without changing its rows,
// their order or its skipped Projects, and the List cache only ever sees an account `gh` named.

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

fn issue(slug: &str, number: u64, updated_at: &str) -> Value {
    json!({
        "number": number, "title": format!("{slug}#{number}"), "state": "OPEN",
        "url": format!("https://github.com/{slug}/issues/{number}"),
        "labels": [], "assignees": [], "author": { "login": "me" }, "comments": [],
        "updatedAt": updated_at
    })
}

fn rows_for(slug: &str) -> Value {
    match slug {
        "acme/alpha" => json!([
            issue(slug, 1, "2026-11-01T00:00:00Z"),
            issue(slug, 2, "2026-11-03T00:00:00Z"),
        ]),
        "acme/gamma" => json!([issue(slug, 3, "2026-11-02T00:00:00Z")]),
        _ => json!([]),
    }
}

/// Answers `gh auth status` per `account(n)` for the n-th ask, and `gh issue list` with the rows
/// above; `failing` is the repository whose listing fails.
fn install_fake(
    account: impl Fn(usize) -> Account + 'static,
    failing: Option<&'static str>,
) -> FakeGhGuard {
    let asked = Rc::new(Cell::new(0));
    gh_fake::install(move |args| {
        if is_auth_status(args) {
            asked.set(asked.get() + 1);
            return account(asked.get()).reply();
        }
        let slug = args
            .iter()
            .position(|arg| arg == "--repo")
            .and_then(|at| args.get(at + 1))
            .expect("an issue list names its repository");
        if failing == Some(slug.as_str()) {
            return gh_fake::failure("gh: HTTP 502");
        }
        gh_fake::success(rows_for(slug).to_string())
    })
}

fn all_projects() -> Vec<Value> {
    vec![
        json!("all"),
        json!("open"),
        json!(PROJECTS.map(|(id, _)| id)),
        json!([]),
        Value::Null,
    ]
}

fn numbers(result: &Value) -> Vec<u64> {
    result["issues"]
        .as_array()
        .expect("issues array")
        .iter()
        .map(|row| row["number"].as_u64().expect("number"))
        .collect()
}

#[tokio::test]
async fn should_list_the_same_rows_in_the_same_order_whatever_the_account_lookup_does() {
    let state = state_with_projects("issues-same-rows", &PROJECTS).await;
    let mut seen: Vec<(Value, Value)> = Vec::new();
    for account in [
        Account::Active("me"),
        Account::NoAccounts,
        Account::Fails,
        Account::Panics,
    ] {
        let _guard = install_fake(move |_| account, Some("acme/beta"));
        let result = issues_list(state.clone(), all_projects())
            .await
            .expect("the list loads");
        // Newest first across Projects; the failed Project is skipped with its own error.
        assert_eq!(numbers(&result), vec![2, 3, 1]);
        assert_eq!(result["skipped"][0]["repositoryId"], "repo-b");
        assert_eq!(result["skipped"].as_array().map(Vec::len), Some(1));
        seen.push((result["issues"].clone(), result["skipped"].clone()));
    }
    assert!(seen.windows(2).all(|pair| pair[0] == pair[1]));
}

#[tokio::test]
async fn should_keep_the_argument_error_when_the_account_lookup_fails() {
    let state = state_with_projects("issues-bad-args", &PROJECTS).await;
    let _guard = install_fake(|_| Account::Fails, None);
    let err = issues_list(state, vec![json!("nonsense")])
        .await
        .expect_err("bad arguments are refused");
    assert_eq!(err.code, "invalid-argument");
}

#[tokio::test]
async fn should_read_and_write_no_cache_when_gh_cannot_name_the_account() {
    for account in [Account::NoAccounts, Account::Fails, Account::Panics] {
        let state = state_with_projects("issues-no-account", &PROJECTS).await;
        let _guard = install_fake(move |_| account, None);
        let result = issues_list(state.clone(), all_projects())
            .await
            .expect("the list loads");
        assert_eq!(numbers(&result), vec![2, 3, 1]);
        assert!(cache_file_stays_absent(&state).await);
    }
}

#[tokio::test]
async fn should_write_the_cache_for_the_account_that_listed_the_rows() {
    let state = state_with_projects("issues-cache-written", &PROJECTS).await;
    let _guard = install_fake(|_| Account::Active("me"), None);
    // A concurrent `clear` elsewhere can void one write-behind, so a second try is allowed.
    let mut written = false;
    for _ in 0..3 {
        issues_list(state.clone(), all_projects())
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
    let state = state_with_projects("issues-account-changed", &PROJECTS).await;
    // The first ask is the lookup that goes with the fetch; the write-behind asks again.
    let _guard = install_fake(
        |n| Account::Active(if n == 1 { "me" } else { "someone-else" }),
        None,
    );
    issues_list(state.clone(), all_projects())
        .await
        .expect("the list loads");
    assert!(cache_file_stays_absent(&state).await);
}
