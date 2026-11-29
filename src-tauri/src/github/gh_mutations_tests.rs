// Tests for `gh_mutations.rs`; split out to stay under the 600-line cap (#806). The pure helpers
// extracted from the `gh`-spawning functions are tested directly.

use super::*;

#[test]
fn merge_method_round_trips_every_valid_literal() {
    for (literal, method) in [
        ("merge", MergeMethod::Merge),
        ("squash", MergeMethod::Squash),
        ("rebase", MergeMethod::Rebase),
    ] {
        assert_eq!(MergeMethod::parse(literal), Some(method));
        assert_eq!(method.as_str(), literal);
    }
}

#[test]
fn merge_method_parse_rejects_unknown_literal() {
    assert_eq!(MergeMethod::parse("bogus"), None);
}

fn wire(merge: bool, squash: bool, rebase: bool) -> RepositoryMergeSettingsWire {
    RepositoryMergeSettingsWire {
        merge_commit_allowed: merge,
        squash_merge_allowed: squash,
        rebase_merge_allowed: rebase,
        viewer_default_merge_method: None,
    }
}

#[test]
fn merge_settings_from_wire_maps_every_viewer_default_literal() {
    for (literal, expected) in [
        ("MERGE", Some(MergeMethod::Merge)),
        ("SQUASH", Some(MergeMethod::Squash)),
        ("squash", Some(MergeMethod::Squash)),
        ("REBASE", Some(MergeMethod::Rebase)),
        ("SOMETHING_NEW", None),
    ] {
        let mut wire = wire(true, true, true);
        wire.viewer_default_merge_method = Some(literal.to_string());
        let settings = merge_settings_from_wire(&wire);
        assert_eq!(settings.viewer_default, expected, "{literal}");
        assert_eq!(settings.allowed.len(), 3);
    }
}

#[test]
fn merge_settings_from_wire_has_no_default_when_the_field_is_absent() {
    let json = r#"{
        "mergeCommitAllowed": true,
        "squashMergeAllowed": false,
        "rebaseMergeAllowed": false
    }"#;
    let wire: RepositoryMergeSettingsWire = serde_json::from_str(json).unwrap();
    let settings = merge_settings_from_wire(&wire);
    assert_eq!(settings.viewer_default, None);
    assert_eq!(settings.allowed, vec![MergeMethod::Merge]);
}

#[test]
fn merge_settings_from_wire_has_no_default_when_the_field_is_explicitly_null() {
    let json = r#"{
        "mergeCommitAllowed": true,
        "squashMergeAllowed": false,
        "rebaseMergeAllowed": false,
        "viewerDefaultMergeMethod": null
    }"#;
    let wire: RepositoryMergeSettingsWire = serde_json::from_str(json).unwrap();
    let settings = merge_settings_from_wire(&wire);
    assert_eq!(settings.viewer_default, None);
    assert_eq!(settings.allowed, vec![MergeMethod::Merge]);
}

#[test]
fn merge_settings_wire_deserializes_the_real_gh_shape_with_a_default() {
    // Shaped like `gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,viewerDefaultMergeMethod`.
    let json = r#"{
        "mergeCommitAllowed": true,
        "squashMergeAllowed": true,
        "rebaseMergeAllowed": false,
        "viewerDefaultMergeMethod": "SQUASH"
    }"#;
    let wire: RepositoryMergeSettingsWire = serde_json::from_str(json).unwrap();
    assert_eq!(
        merge_settings_from_wire(&wire),
        RepositoryMergeSettings {
            allowed: vec![MergeMethod::Merge, MergeMethod::Squash],
            viewer_default: Some(MergeMethod::Squash),
        }
    );
}

#[test]
fn repository_merge_settings_from_wire_covers_every_boolean_combination_in_order() {
    // Order is always merge/squash/rebase, whichever booleans are set.
    let cases: [(bool, bool, bool, &[MergeMethod]); 8] = [
        (false, false, false, &[]),
        (true, false, false, &[MergeMethod::Merge]),
        (false, true, false, &[MergeMethod::Squash]),
        (false, false, true, &[MergeMethod::Rebase]),
        (
            true,
            true,
            false,
            &[MergeMethod::Merge, MergeMethod::Squash],
        ),
        (
            true,
            false,
            true,
            &[MergeMethod::Merge, MergeMethod::Rebase],
        ),
        (
            false,
            true,
            true,
            &[MergeMethod::Squash, MergeMethod::Rebase],
        ),
        (
            true,
            true,
            true,
            &[MergeMethod::Merge, MergeMethod::Squash, MergeMethod::Rebase],
        ),
    ];
    for (merge, squash, rebase, expected) in cases {
        assert_eq!(
            repository_merge_settings_from_wire(&wire(merge, squash, rebase)),
            expected.to_vec(),
            "merge={merge} squash={squash} rebase={rebase}"
        );
    }
}

fn graphql_str(variables: &[(&str, GraphqlValue<'_>)], key: &str) -> Option<String> {
    variables.iter().find(|(k, _)| *k == key).map(|(_, v)| {
        let GraphqlValue::Str(s) = v else {
            panic!("expected GraphqlValue::Str for {key}");
        };
        (*s).to_string()
    })
}

#[test]
fn build_approve_review_variables_pins_pull_request_id_and_commit_oid() {
    let pinned = PinnedReview {
        pull_request_id: "PR_kwFOAbc",
        head_sha: "deadbeef",
    };
    let variables = build_approve_review_variables(&pinned, None);

    assert_eq!(
        graphql_str(&variables, "pullRequestId"),
        Some("PR_kwFOAbc".to_string())
    );
    assert_eq!(
        graphql_str(&variables, "commitOID"),
        Some("deadbeef".to_string())
    );
    assert_eq!(
        graphql_str(&variables, "event"),
        Some("APPROVE".to_string())
    );
    assert_eq!(graphql_str(&variables, "body"), None);
}

#[test]
fn build_approve_review_variables_includes_body_when_present() {
    let pinned = PinnedReview {
        pull_request_id: "PR_kwFOAbc",
        head_sha: "deadbeef",
    };
    let variables = build_approve_review_variables(&pinned, Some("Looks good."));

    assert_eq!(
        graphql_str(&variables, "body"),
        Some("Looks good.".to_string())
    );
}

#[test]
fn build_review_argv_approve_has_no_body_flag_without_a_body() {
    let args = build_review_argv(42, "octocat/refract", ReviewVerdict::Approve, None);
    assert_eq!(
        args,
        vec![
            "pr",
            "review",
            "42",
            "--repo",
            "octocat/refract",
            "--approve"
        ]
    );
}

#[test]
fn build_review_argv_comment_includes_body_flag_and_text() {
    let args = build_review_argv(
        42,
        "octocat/refract",
        ReviewVerdict::Comment,
        Some("Nice work."),
    );
    assert_eq!(
        args,
        vec![
            "pr",
            "review",
            "42",
            "--repo",
            "octocat/refract",
            "--comment",
            "--body",
            "Nice work.",
        ]
    );
}

#[test]
fn build_review_argv_request_changes_uses_the_right_flag() {
    let args = build_review_argv(7, "octocat/refract", ReviewVerdict::RequestChanges, None);
    assert_eq!(
        args,
        vec![
            "pr",
            "review",
            "7",
            "--repo",
            "octocat/refract",
            "--request-changes",
        ]
    );
}

#[test]
fn build_merge_argv_always_includes_match_head_commit_with_the_exact_sha() {
    for (method, flag) in [
        (MergeMethod::Merge, "--merge"),
        (MergeMethod::Squash, "--squash"),
        (MergeMethod::Rebase, "--rebase"),
    ] {
        let args = build_merge_argv(42, "octocat/refract", method, "cafef00d");
        assert_eq!(
            args,
            vec![
                "pr",
                "merge",
                "42",
                "--repo",
                "octocat/refract",
                flag,
                "--match-head-commit",
                "cafef00d",
            ]
        );
    }
}

#[test]
fn classify_merge_failure_reads_a_conflict_shaped_stderr_as_not_mergeable() {
    let error = classify_merge_failure("Pull Request is not mergeable", "");
    assert_eq!(error.code, GhErrorCode::NotMergeable);
    assert_eq!(error.message, "Pull Request is not mergeable");
}

#[test]
fn classify_merge_failure_falls_back_to_shared_gh_failure_classification() {
    let error = classify_merge_failure("not logged into any GitHub hosts", "");
    assert_eq!(error.code, GhErrorCode::GhUnavailable);
}

#[test]
fn classify_merge_failure_redacts_a_github_token_found_in_stderr() {
    // Split across fragments so no literal here reads as a live credential.
    let token = format!("{}{}", "ghp_", "1234567890abcdef");
    let stderr = format!("merge conflict with {token}");
    let error = classify_merge_failure(&stderr, "");
    assert_eq!(error.code, GhErrorCode::NotMergeable);
    assert!(!error.message.contains(&token));
}

#[test]
fn build_update_branch_argv_merges_by_default_and_rebases_on_request() {
    for (rebase, method) in [(false, "MERGE"), (true, "REBASE")] {
        let argv = build_update_branch_argv("PR_node1", "abc123", rebase);
        assert_eq!(&argv[..3], ["api", "graphql", "-f"]);
        assert!(argv[3].starts_with("query=mutation("));
        assert!(argv[3].contains("updatePullRequestBranch"));
        assert!(argv[3].contains("expectedHeadOid"));
        assert_eq!(
            &argv[4..],
            [
                "-f",
                "pullRequestId=PR_node1",
                "-f",
                "expectedHeadOid=abc123",
                "-f",
                &format!("updateMethod={method}"),
            ]
        );
    }
}

#[test]
fn should_keep_update_branch_variables_out_of_the_query_text() {
    let argv = build_update_branch_argv("PR_x\"; drop", "abc", false);
    assert!(!argv[3].contains("PR_x"));
    assert!(argv.contains(&"pullRequestId=PR_x\"; drop".to_string()));
}

#[test]
fn should_classify_a_moved_head_in_the_graphql_error_texts_as_stale() {
    for text in [
        "gh: Head branch was modified. Review and try the update again.",
        "gh: Head branch is out of date. Review and try the update again.",
        "gh: Expected head OID did not match the pull request head",
    ] {
        let error = classify_update_branch_failure(text, "");
        assert_eq!(error.code, GhErrorCode::Stale, "{text}");
    }
    let from_stdout = classify_update_branch_failure(
        "gh: GraphQL: something",
        r#"{"errors":[{"message":"Head branch was modified. Review and try the update again."}]}"#,
    );
    assert_eq!(from_stdout.code, GhErrorCode::Stale);
}

#[test]
fn should_classify_graphql_conflict_error_texts_as_not_mergeable() {
    for text in [
        "merge conflict between base and head",
        "gh: GraphQL: Cannot update PR branch due to conflicts",
    ] {
        let error = classify_update_branch_failure(text, "");
        assert_eq!(error.code, GhErrorCode::NotMergeable, "{text}");
        assert_eq!(error.message, text);
    }
}

#[test]
fn classify_update_branch_failure_falls_back_to_shared_gh_failure_classification() {
    let error = classify_update_branch_failure("not logged into any GitHub hosts", "");
    assert_eq!(error.code, GhErrorCode::GhUnavailable);
}

#[test]
fn repository_merge_settings_wire_deserializes_a_non_trivial_combination() {
    // Shaped like `gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed`.
    let json = r#"{
        "mergeCommitAllowed": false,
        "squashMergeAllowed": true,
        "rebaseMergeAllowed": false
    }"#;
    let wire: RepositoryMergeSettingsWire = serde_json::from_str(json).unwrap();
    assert!(!wire.merge_commit_allowed);
    assert!(wire.squash_merge_allowed);
    assert!(!wire.rebase_merge_allowed);
}

#[test]
fn threads_and_timeline_envelope_deserializes_the_real_graphql_shape() {
    // Shaped like the real GraphQL envelope: a file-level thread (`line: null`), a deleted-account
    // `IssueComment` (`author: null`), and a PENDING review that `build_timeline` drops.
    let json = r#"{
        "repository": {
            "pullRequest": {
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
            }
        }
    }"#;
    let data: ThreadsAndTimelineData = serde_json::from_str(json).unwrap();
    let pull_request = data.repository.pull_request;
    assert_eq!(pull_request.id, "PR_1");
    assert_eq!(pull_request.review_threads.nodes.len(), 1);
    assert_eq!(pull_request.review_threads.nodes[0].line, None);
    assert_eq!(pull_request.review_threads.nodes[0].path, "src/lib.rs");
    assert_eq!(pull_request.timeline_items.nodes.len(), 2);
    assert!(pull_request.timeline_items.nodes[0].author.is_none());
    assert_eq!(
        pull_request.timeline_items.nodes[1].state.as_deref(),
        Some("PENDING")
    );
    assert_eq!(pull_request.timeline_items.nodes[1].submitted_at, None);
}
