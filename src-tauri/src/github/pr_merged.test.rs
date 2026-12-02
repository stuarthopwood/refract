use std::cell::Cell;
use std::path::PathBuf;
use std::rc::Rc;

use serde_json::{json, Value};

use super::*;
use crate::git::test_support::{init_repo, run_git};
use crate::github::gh_fake;

const CREATED: &str = "2026-01-10T00:00:00.000Z";

async fn repo_with_origin() -> PathBuf {
    let dir = init_repo().await;
    run_git(
        &dir,
        &[
            "remote",
            "add",
            "origin",
            "https://github.com/acme/widgets.git",
        ],
    )
    .await;
    dir
}

fn pr(number: u64, state: &str, merged_at: Option<&str>, owner: Option<&str>) -> Value {
    json!({
        "number": number,
        "url": format!("https://github.com/acme/widgets/pull/{number}"),
        "state": state,
        "mergedAt": merged_at,
        "headRepositoryOwner": owner.map(|login| json!({ "login": login })),
    })
}

fn merged(number: u64, merged_at: &str) -> Value {
    pr(number, "MERGED", Some(merged_at), Some("acme"))
}

fn answer(nodes: Vec<Value>) -> String {
    json!({ "data": { "repository": { "pullRequests": { "nodes": nodes } } } }).to_string()
}

/// Asks with a fresh session id, so the process-wide cache never carries one test into another.
async fn ask(nodes: Vec<Value>) -> MergedLookup {
    let repo = repo_with_origin().await;
    let body = answer(nodes);
    let _fake = gh_fake::install(move |_| gh_fake::success(body.clone()));
    let id = uuid::Uuid::new_v4().to_string();
    merged_pr_for_branch(&id, &repo, "feat/x", CREATED).await
}

fn assert_merged(lookup: MergedLookup, number: u64) {
    match lookup {
        MergedLookup::Merged { number: n, url, .. } => {
            assert_eq!(n, number);
            assert_eq!(
                url,
                format!("https://github.com/acme/widgets/pull/{number}")
            );
        }
        other => panic!("expected Merged, got {other:?}"),
    }
}

#[tokio::test]
async fn should_report_a_merged_pull_request_with_its_number_url_and_merge_time() {
    let lookup = ask(vec![merged(7, "2026-01-12T09:30:00Z")]).await;
    assert_eq!(
        lookup,
        MergedLookup::Merged {
            number: 7,
            url: "https://github.com/acme/widgets/pull/7".to_string(),
            merged_at: "2026-01-12T09:30:00Z".to_string(),
        }
    );
}

#[tokio::test]
async fn should_not_report_merged_while_the_branch_has_an_open_pull_request() {
    let lookup = ask(vec![
        pr(9, "OPEN", None, Some("acme")),
        merged(7, "2026-01-12T09:30:00Z"),
    ])
    .await;
    assert_eq!(lookup, MergedLookup::NotMerged);
}

#[tokio::test]
async fn should_not_report_merged_for_a_pull_request_from_another_owners_fork() {
    let lookup = ask(vec![pr(
        7,
        "MERGED",
        Some("2026-01-12T09:30:00Z"),
        Some("someone-else"),
    )])
    .await;
    assert_eq!(lookup, MergedLookup::NotMerged);
}

#[tokio::test]
async fn should_not_report_merged_when_the_head_owner_is_unknown() {
    let lookup = ask(vec![pr(7, "MERGED", Some("2026-01-12T09:30:00Z"), None)]).await;
    assert_eq!(lookup, MergedLookup::NotMerged);
}

#[tokio::test]
async fn should_compare_the_head_owner_without_regard_to_case() {
    let lookup = ask(vec![pr(
        7,
        "MERGED",
        Some("2026-01-12T09:30:00Z"),
        Some("ACME"),
    )])
    .await;
    assert_merged(lookup, 7);
}

#[tokio::test]
async fn should_not_report_merged_when_the_merge_predates_the_session_a_reused_branch_name() {
    let lookup = ask(vec![merged(3, "2026-01-09T23:59:59Z")]).await;
    assert_eq!(lookup, MergedLookup::NotMerged);
}

#[tokio::test]
async fn should_report_merged_when_the_merge_is_exactly_at_the_session_start() {
    let lookup = ask(vec![merged(3, "2026-01-10T00:00:00Z")]).await;
    assert_merged(lookup, 3);
}

#[tokio::test]
async fn should_judge_the_most_recently_merged_pull_request_whatever_the_listing_order() {
    let old = merged(3, "2026-01-02T00:00:00Z");
    let new = merged(8, "2026-01-20T00:00:00Z");
    assert_merged(ask(vec![new.clone(), old.clone()]).await, 8);
    assert_merged(ask(vec![old, new]).await, 8);
}

#[tokio::test]
async fn should_not_report_merged_when_the_branch_has_no_pull_request() {
    assert_eq!(ask(vec![]).await, MergedLookup::NotMerged);
}

#[tokio::test]
async fn should_not_report_merged_for_a_closed_unmerged_pull_request() {
    let lookup = ask(vec![pr(4, "CLOSED", None, Some("acme"))]).await;
    assert_eq!(lookup, MergedLookup::NotMerged);
}

#[tokio::test]
async fn should_be_unavailable_for_malformed_json() {
    let repo = repo_with_origin().await;
    let _fake = gh_fake::install(|_| gh_fake::success("{ not json"));
    let lookup = merged_pr_for_branch("s-malformed", &repo, "feat/x", CREATED).await;
    assert_eq!(lookup, MergedLookup::Unavailable);
}

#[tokio::test]
async fn should_be_unavailable_when_gh_fails_or_times_out() {
    let repo = repo_with_origin().await;
    {
        let _fake = gh_fake::install(|_| gh_fake::failure("gh: HTTP 502"));
        let lookup = merged_pr_for_branch("s-fails", &repo, "feat/x", CREATED).await;
        assert_eq!(lookup, MergedLookup::Unavailable);
    }
    let _fake = gh_fake::install(|_| gh_fake::timeout());
    let lookup = merged_pr_for_branch("s-times-out", &repo, "feat/x", CREATED).await;
    assert_eq!(lookup, MergedLookup::Unavailable);
}

#[tokio::test]
async fn should_be_unavailable_when_the_repository_is_missing_from_the_answer() {
    let repo = repo_with_origin().await;
    let _fake = gh_fake::install(|_| gh_fake::success(r#"{"data":{"repository":null}}"#));
    let lookup = merged_pr_for_branch("s-no-repo", &repo, "feat/x", CREATED).await;
    assert_eq!(lookup, MergedLookup::Unavailable);
}

#[tokio::test]
async fn should_be_unavailable_for_a_merged_pull_request_with_no_usable_merge_time_or_url() {
    let no_time = pr(7, "MERGED", None, Some("acme"));
    assert_eq!(ask(vec![no_time]).await, MergedLookup::Unavailable);
    let mut bad_url = merged(7, "2026-01-12T09:30:00Z");
    bad_url["url"] = json!("javascript:alert(1)");
    assert_eq!(ask(vec![bad_url]).await, MergedLookup::Unavailable);
}

#[tokio::test]
async fn should_be_unavailable_without_calling_gh_when_the_session_start_is_unreadable() {
    let repo = repo_with_origin().await;
    let calls = Rc::new(Cell::new(0));
    let seen = calls.clone();
    let _fake = gh_fake::install(move |_| {
        seen.set(seen.get() + 1);
        gh_fake::success(answer(vec![]))
    });
    let lookup = merged_pr_for_branch("s-bad-start", &repo, "feat/x", "yesterday").await;
    assert_eq!(lookup, MergedLookup::Unavailable);
    assert_eq!(calls.get(), 0);
}

#[tokio::test]
async fn should_answer_a_repeat_question_from_the_cache_until_forgotten() {
    let repo = repo_with_origin().await;
    let calls = Rc::new(Cell::new(0));
    let seen = calls.clone();
    let body = answer(vec![merged(7, "2026-01-12T09:30:00Z")]);
    let _fake = gh_fake::install(move |_| {
        seen.set(seen.get() + 1);
        gh_fake::success(body.clone())
    });
    let id = uuid::Uuid::new_v4().to_string();
    let first = merged_pr_for_branch(&id, &repo, "feat/x", CREATED).await;
    let second = merged_pr_for_branch(&id, &repo, "feat/x", CREATED).await;
    assert_eq!(first, second);
    assert_eq!(calls.get(), 1);

    forget(&id);
    merged_pr_for_branch(&id, &repo, "feat/x", CREATED).await;
    assert_eq!(calls.get(), 2);
}

#[tokio::test]
async fn should_not_ask_again_for_60_seconds_after_an_unavailable_answer() {
    let repo = repo_with_origin().await;
    let calls = Rc::new(Cell::new(0));
    let seen = calls.clone();
    let _fake = gh_fake::install(move |_| {
        seen.set(seen.get() + 1);
        gh_fake::failure("gh: offline")
    });
    let id = uuid::Uuid::new_v4().to_string();
    let t0 = Instant::now();
    lookup_at(t0, &id, &repo, "feat/x", CREATED).await;
    let held = lookup_at(t0 + Duration::from_secs(59), &id, &repo, "feat/x", CREATED).await;
    assert_eq!(held, MergedLookup::Unavailable);
    assert_eq!(calls.get(), 1);

    lookup_at(t0 + Duration::from_secs(60), &id, &repo, "feat/x", CREATED).await;
    assert_eq!(calls.get(), 2);
}

#[tokio::test]
async fn should_ask_again_once_a_settled_answer_is_five_minutes_old() {
    let repo = repo_with_origin().await;
    let calls = Rc::new(Cell::new(0));
    let seen = calls.clone();
    let body = answer(vec![]);
    let _fake = gh_fake::install(move |_| {
        seen.set(seen.get() + 1);
        gh_fake::success(body.clone())
    });
    let id = uuid::Uuid::new_v4().to_string();
    let t0 = Instant::now();
    lookup_at(t0, &id, &repo, "feat/x", CREATED).await;
    lookup_at(t0 + Duration::from_secs(299), &id, &repo, "feat/x", CREATED).await;
    assert_eq!(calls.get(), 1);
    lookup_at(t0 + Duration::from_secs(300), &id, &repo, "feat/x", CREATED).await;
    assert_eq!(calls.get(), 2);
}
