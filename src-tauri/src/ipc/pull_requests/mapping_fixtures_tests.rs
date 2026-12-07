// Fixtures from real camelCase `gh` JSON, run through `mapping.rs`; regression for a Team review
// request (no `login` key) that failed to map instead of falling back to "unknown".

use super::*;
use crate::github::gh_pull_requests::{GhPrListEntry, GhSearchEntry};

/// A team review request has no `login` key in real `gh` output; `#[serde(default)]` on
/// `GhActor` lets it deserialise with `login: None`.
const TEAM_REVIEWER_JSON: &str = r#"{"name":"Some Team","__typename":"Team"}"#;

#[test]
fn gh_pr_list_entry_deserialises_camel_case_and_maps_team_reviewer_to_unknown() {
    let json = format!(
        r#"{{
            "number": 42,
            "title": "Add README",
            "state": "OPEN",
            "isDraft": false,
            "author": {{"login": "octocat", "name": null}},
            "headRefName": "feature",
            "baseRefName": "main",
            "updatedAt": "2024-01-01T00:00:00Z",
            "statusCheckRollup": [{{"status": "COMPLETED", "conclusion": "SUCCESS", "state": null}}],
            "labels": [{{"name": "bug"}}],
            "reviewRequests": [{TEAM_REVIEWER_JSON}, {{"login": "reviewer-1", "name": null}}],
            "assignees": [{{"login": "octocat", "name": null}}]
        }}"#
    );
    let entry: GhPrListEntry = serde_json::from_str(&json).expect("GhPrListEntry fixture parses");

    assert_eq!(entry.number, 42);
    assert!(matches!(
        map_pull_request_state(&entry.state, entry.is_draft),
        PullRequestState::Open
    ));
    assert_eq!(map_actor(Some(&entry.author)).login, "octocat");
    let team = map_actor(entry.review_requests.first());
    assert_eq!(team.login, "unknown");
    assert_eq!(team.name, Some("Some Team".to_string()));
    assert_eq!(map_actor(entry.review_requests.get(1)).login, "reviewer-1");
    assert_eq!(
        map_check_state(entry.status_check_rollup.as_deref()),
        CheckStateOrNone::Passed
    );
}

#[test]
fn gh_search_entry_deserialises_camel_case() {
    let json = r#"{
        "number": 9,
        "title": "Tidy docs",
        "state": "MERGED",
        "isDraft": false,
        "author": {"login": "octocat", "name": null},
        "url": "https://github.com/stuarthopwood/refract/pull/9",
        "updatedAt": "2024-02-02T00:00:00Z",
        "labels": [{"name": "docs"}]
    }"#;
    let entry: GhSearchEntry = serde_json::from_str(json).expect("GhSearchEntry fixture parses");

    assert!(matches!(
        map_pull_request_state(&entry.state, entry.is_draft),
        PullRequestState::Merged
    ));
    assert_eq!(map_actor(Some(&entry.author)).login, "octocat");
    assert_eq!(entry.url, "https://github.com/stuarthopwood/refract/pull/9");
}

/// `headRepositoryOwner` has no `#[serde(default)]`: real `gh` sends an actor (cross-repository)
/// or `null` (same-repository), never omits it.
fn gh_pr_view_detail_json(is_cross_repository: bool, head_repository_owner: &str) -> String {
    format!(
        r#"{{
            "title": "Fix bug",
            "number": 7,
            "state": "OPEN",
            "author": {{"login": "octocat", "name": null}},
            "baseRefName": "main",
            "headRefName": "octocat:fix-bug",
            "reviewRequests": [{TEAM_REVIEWER_JSON}],
            "assignees": [],
            "labels": [],
            "commits": [{{"oid": "abc123", "messageHeadline": "Fix bug"}}],
            "mergeStateStatus": "CLEAN",
            "mergeable": "MERGEABLE",
            "additions": 3,
            "deletions": 1,
            "changedFiles": 1,
            "files": [{{"path": "src/lib.rs", "additions": 3, "deletions": 1, "changeType": "modified"}}],
            "isDraft": false,
            "statusCheckRollup": null,
            "updatedAt": "2024-05-01T00:00:00Z",
            "headRefOid": "abc123",
            "body": "This fixes a bug.",
            "isCrossRepository": {is_cross_repository},
            "headRepositoryOwner": {head_repository_owner}
        }}"#
    )
}

#[test]
fn gh_pr_view_detail_deserialises_camel_case_cross_repository_true_with_owner() {
    let json = gh_pr_view_detail_json(true, r#"{"login": "octocat", "name": null}"#);
    let detail: GhPrViewDetail =
        serde_json::from_str(&json).expect("GhPrViewDetail (cross-repo) fixture parses");

    assert!(detail.is_cross_repository);
    assert_eq!(
        map_actor(detail.head_repository_owner.as_ref()).login,
        "octocat"
    );
    let team = map_actor(detail.review_requests.first());
    assert_eq!(team.login, "unknown");
    assert_eq!(team.name, Some("Some Team".to_string()));
    assert_eq!(
        map_check_state(detail.status_check_rollup.as_deref()),
        CheckStateOrNone::None
    );
    let changed = map_changed_files(&detail, None);
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].path, "src/lib.rs");
    assert_eq!(changed[0].patch, None);
}

#[test]
fn gh_pr_view_detail_deserialises_camel_case_cross_repository_false_without_owner() {
    let json = gh_pr_view_detail_json(false, "null");
    let detail: GhPrViewDetail =
        serde_json::from_str(&json).expect("GhPrViewDetail (same-repo) fixture parses");

    assert!(!detail.is_cross_repository);
    assert!(detail.head_repository_owner.is_none());
}

/// The inner `pullRequest` shape `build_timeline` receives, as JSON to exercise `__typename` and
/// the null `line`, `author` and `submittedAt` that real `gh` output sends.
#[test]
fn threads_and_timeline_json_fixture_maps_through_build_timeline() {
    let json = r#"{
        "id": "PR_1",
        "reviewThreads": {
            "nodes": [
                {
                    "id": "THREAD_1",
                    "isResolved": false,
                    "isOutdated": false,
                    "path": "src/lib.rs",
                    "line": null,
                    "diffSide": "RIGHT",
                    "comments": {
                        "nodes": [
                            {
                                "id": "COMMENT_1",
                                "author": { "login": "alice" },
                                "body": "looks good",
                                "createdAt": "2024-01-01T00:00:00Z"
                            }
                        ]
                    }
                }
            ]
        },
        "timelineItems": {
            "nodes": [
                {
                    "__typename": "IssueComment",
                    "id": "IC_1",
                    "author": null,
                    "body": "a comment",
                    "createdAt": "2024-01-02T00:00:00Z"
                },
                {
                    "__typename": "PullRequestReview",
                    "id": "REVIEW_1",
                    "author": { "login": "bob" },
                    "state": "PENDING",
                    "body": "",
                    "submittedAt": null
                }
            ]
        }
    }"#;
    let data: GhThreadsAndTimeline =
        serde_json::from_str(json).expect("GhThreadsAndTimeline fixture parses");

    let timeline = build_timeline(&data);
    // The pending review is dropped (no verdict); the rest sort by earliest timestamp.
    assert_eq!(timeline.len(), 2);
    match &timeline[0] {
        TimelineEntry::ReviewThread { thread } => {
            assert_eq!(thread.id, "THREAD_1");
            assert_eq!(thread.line, None);
        }
        other => panic!("expected a ReviewThread entry, got {other:?}"),
    }
    match &timeline[1] {
        TimelineEntry::Comment { id, author, .. } => {
            assert_eq!(id, "IC_1");
            assert_eq!(author.login, "unknown");
        }
        other => panic!("expected a Comment entry, got {other:?}"),
    }
}

/// The base detail fixture with `mergeStateStatus`, `reviewDecision` and `reviews` replaced;
/// `None` omits `reviewDecision` the way `gh` does when no review is required.
fn detail_with_review_state(
    merge_state_status: &str,
    review_decision: Option<&str>,
    reviews: serde_json::Value,
    review_requests: serde_json::Value,
) -> GhPrViewDetail {
    let mut value: serde_json::Value =
        serde_json::from_str(&gh_pr_view_detail_json(false, "null")).expect("base fixture parses");
    value["mergeStateStatus"] = merge_state_status.into();
    value["reviews"] = reviews;
    value["reviewRequests"] = review_requests;
    if let Some(decision) = review_decision {
        value["reviewDecision"] = decision.into();
    }
    serde_json::from_value(value).expect("review-state fixture parses")
}

#[test]
fn should_offer_update_branch_from_the_base_comparison_whatever_the_merge_state() {
    // A behind PR that is BLOCKED or DIRTY still offers Update branch (FR-261).
    for status in ["BEHIND", "BLOCKED", "DIRTY", "CLEAN", "UNKNOWN"] {
        assert!(
            map_behind_base(Some(3), status),
            "{status} with behind_by 3"
        );
        assert!(
            !map_behind_base(Some(0), status),
            "{status} with behind_by 0"
        );
    }
}

#[test]
fn should_fall_back_to_a_behind_merge_state_when_the_comparison_is_unavailable() {
    for (status, expected) in [
        ("BEHIND", true),
        ("behind", true),
        ("CLEAN", false),
        ("DIRTY", false),
        ("BLOCKED", false),
        ("UNKNOWN", false),
    ] {
        assert_eq!(map_behind_base(None, status), expected, "{status}");
    }
}

#[test]
fn review_decision_maps_every_value_and_reads_absent_or_empty_as_null() {
    for (decision, expected) in [
        (Some("APPROVED"), Some(ReviewDecision::Approved)),
        (
            Some("CHANGES_REQUESTED"),
            Some(ReviewDecision::ChangesRequested),
        ),
        (
            Some("REVIEW_REQUIRED"),
            Some(ReviewDecision::ReviewRequired),
        ),
        (Some(""), None),
        (Some("SOMETHING_NEW"), None),
        (None, None),
    ] {
        let detail = detail_with_review_state(
            "CLEAN",
            decision,
            serde_json::json!([]),
            serde_json::json!([]),
        );
        assert_eq!(
            map_review_decision(detail.review_decision.as_deref()),
            expected,
            "{decision:?}"
        );
    }
}

#[test]
fn an_unknown_mergeable_state_stays_unknown_while_behind_base_is_false() {
    let detail = detail_with_review_state(
        "UNKNOWN",
        None,
        serde_json::json!([]),
        serde_json::json!([]),
    );
    assert!(matches!(
        map_mergeable_state("UNKNOWN"),
        MergeableState::Unknown
    ));
    assert!(!map_behind_base(None, &detail.merge_state_status));
}

#[test]
fn reviewer_verdicts_join_reviews_with_pending_requests() {
    let detail = detail_with_review_state(
        "CLEAN",
        Some("CHANGES_REQUESTED"),
        serde_json::json!([
            { "author": { "login": "alice" }, "state": "APPROVED" },
            { "author": { "login": "bob" }, "state": "CHANGES_REQUESTED" },
            { "author": { "login": "carol" }, "state": "COMMENTED" },
            { "author": { "login": "dave" }, "state": "DISMISSED" },
            { "author": { "login": "erin" }, "state": "APPROVED" }
        ]),
        serde_json::json!([
            { "login": "erin", "name": null },
            { "login": "frank", "name": null },
            { "name": "Some Team", "__typename": "Team" }
        ]),
    );
    let verdicts = map_reviewer_verdicts(&detail.reviews, &detail.review_requests);
    let rows: Vec<(&str, ReviewerVerdictKind)> = verdicts
        .iter()
        .map(|v| (v.reviewer.login.as_str(), v.verdict))
        .collect();
    // dave's dismissed review is dropped; erin was re-requested, so she reads pending.
    assert_eq!(
        rows,
        vec![
            ("alice", ReviewerVerdictKind::Approved),
            ("bob", ReviewerVerdictKind::ChangesRequested),
            ("carol", ReviewerVerdictKind::Commented),
            ("erin", ReviewerVerdictKind::Pending),
            ("frank", ReviewerVerdictKind::Pending),
            ("unknown", ReviewerVerdictKind::Pending),
        ]
    );
}

fn verdict_rows(reviews: serde_json::Value) -> Vec<(String, ReviewerVerdictKind)> {
    let detail = detail_with_review_state("CLEAN", None, reviews, serde_json::json!([]));
    map_reviewer_verdicts(&detail.reviews, &detail.review_requests)
        .into_iter()
        .map(|v| (v.reviewer.login, v.verdict))
        .collect()
}

#[test]
fn should_keep_an_approval_when_the_same_reviewer_comments_later() {
    let rows = verdict_rows(serde_json::json!([
        { "author": { "login": "alice" }, "state": "APPROVED", "submittedAt": "2026-11-01T10:00:00Z" },
        { "author": { "login": "alice" }, "state": "COMMENTED", "submittedAt": "2026-11-01T11:00:00Z" }
    ]));
    assert_eq!(
        rows,
        vec![("alice".to_string(), ReviewerVerdictKind::Approved)]
    );
}

#[test]
fn should_keep_a_change_request_when_the_same_reviewer_comments_later() {
    let rows = verdict_rows(serde_json::json!([
        { "author": { "login": "bob" }, "state": "CHANGES_REQUESTED", "submittedAt": "2026-11-01T10:00:00Z" },
        { "author": { "login": "bob" }, "state": "COMMENTED", "submittedAt": "2026-11-01T11:00:00Z" }
    ]));
    assert_eq!(
        rows,
        vec![("bob".to_string(), ReviewerVerdictKind::ChangesRequested)]
    );
}

#[test]
fn should_let_a_later_approval_replace_an_earlier_change_request() {
    let rows = verdict_rows(serde_json::json!([
        { "author": { "login": "bob" }, "state": "CHANGES_REQUESTED", "submittedAt": "2026-11-01T10:00:00Z" },
        { "author": { "login": "bob" }, "state": "APPROVED", "submittedAt": "2026-11-01T12:00:00Z" }
    ]));
    assert_eq!(
        rows,
        vec![("bob".to_string(), ReviewerVerdictKind::Approved)]
    );
}

#[test]
fn should_order_reviews_by_submission_not_by_list_position() {
    let rows = verdict_rows(serde_json::json!([
        { "author": { "login": "bob" }, "state": "APPROVED", "submittedAt": "2026-11-01T12:00:00Z" },
        { "author": { "login": "bob" }, "state": "CHANGES_REQUESTED", "submittedAt": "2026-11-01T10:00:00Z" }
    ]));
    assert_eq!(
        rows,
        vec![("bob".to_string(), ReviewerVerdictKind::Approved)]
    );
}

#[test]
fn should_drop_a_dismissed_review_and_ignore_a_pending_one() {
    let rows = verdict_rows(serde_json::json!([
        { "author": { "login": "dave" }, "state": "APPROVED", "submittedAt": "2026-11-01T10:00:00Z" },
        { "author": { "login": "dave" }, "state": "DISMISSED", "submittedAt": "2026-11-01T11:00:00Z" },
        { "author": { "login": "erin" }, "state": "APPROVED", "submittedAt": "2026-11-01T10:00:00Z" },
        { "author": { "login": "erin" }, "state": "PENDING", "submittedAt": null }
    ]));
    assert_eq!(
        rows,
        vec![("erin".to_string(), ReviewerVerdictKind::Approved)]
    );
}

#[test]
fn review_state_serialises_kebab_case_literals_the_renderer_reads() {
    assert_eq!(
        serde_json::to_value(ReviewDecision::ChangesRequested).unwrap(),
        serde_json::json!("changes-requested")
    );
    assert_eq!(
        serde_json::to_value(ReviewerVerdictKind::Pending).unwrap(),
        serde_json::json!("pending")
    );
}
