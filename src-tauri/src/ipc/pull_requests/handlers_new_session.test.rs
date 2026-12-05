// A Session started from a pull request runs the Project's config only for its own branch.

use super::*;

fn detail(is_cross_repository: bool) -> gh_pull_requests::GhPrViewDetail {
    serde_json::from_value(serde_json::json!({
        "title": "Fix bug",
        "number": 7,
        "state": "OPEN",
        "author": {"login": "octocat", "name": null},
        "baseRefName": "main",
        "headRefName": "fix-bug",
        "reviewRequests": [],
        "assignees": [],
        "labels": [],
        "commits": [],
        "mergeStateStatus": "CLEAN",
        "mergeable": "MERGEABLE",
        "additions": 0,
        "deletions": 0,
        "changedFiles": 0,
        "files": [],
        "isDraft": false,
        "statusCheckRollup": null,
        "updatedAt": "2024-05-01T00:00:00Z",
        "headRefOid": "abc123",
        "body": "",
        "isCrossRepository": is_cross_repository,
        "headRepositoryOwner": null
    }))
    .expect("the detail fixture parses")
}

#[test]
fn a_fork_branch_is_untrusted() {
    assert!(branch_is_untrusted(Some(&detail(true))));
}

#[test]
fn a_same_repository_branch_is_not() {
    assert!(!branch_is_untrusted(Some(&detail(false))));
}

#[test]
fn an_unreadable_view_cannot_rule_a_fork_out() {
    assert!(branch_is_untrusted(None));
}
