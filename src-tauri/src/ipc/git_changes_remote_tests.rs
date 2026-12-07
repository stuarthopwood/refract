// Tests for `git_changes_remote.rs`: argument validation and the one-request-per-Session claim, none of which touch disk or the network.

use super::*;
use crate::git::git::{GitError, GitErrorCode};
use crate::github::gh::{GhError, GhErrorCode};

fn form(args: Vec<Value>) -> Result<PullRequestForm, IpcError> {
    parse_pull_request_form(&args)
}

#[test]
fn push_options_default_to_no_force_when_absent_or_null() {
    for args in [vec![json!("s1")], vec![json!("s1"), Value::Null]] {
        assert_eq!(
            parse_push_options(&args).unwrap(),
            PushOptions {
                force_with_lease: false,
                ..PushOptions::default()
            }
        );
    }
}

#[test]
fn an_empty_options_object_is_no_force() {
    let args = [json!("s1"), json!({})];

    assert!(!parse_push_options(&args).unwrap().force_with_lease);
}

#[test]
fn a_force_flag_is_read_in_both_directions() {
    let on = parse_push_options(&[json!("s1"), json!({ "forceWithLease": true })]).unwrap();
    let off = parse_push_options(&[json!("s1"), json!({ "forceWithLease": false })]).unwrap();

    assert!(on.force_with_lease);
    assert!(!off.force_with_lease);
}

#[test]
fn a_null_force_flag_is_no_force() {
    let args = [json!("s1"), json!({ "forceWithLease": null })];

    assert!(!parse_push_options(&args).unwrap().force_with_lease);
}

#[test]
fn a_force_flag_that_is_not_a_boolean_is_refused() {
    for flag in [json!("true"), json!(1), json!([true])] {
        let err = parse_push_options(&[json!("s1"), json!({ "forceWithLease": flag })])
            .expect_err("non-boolean flag");

        assert_eq!(err.code, "invalid-argument");
        assert!(err.message.contains("forceWithLease"), "{}", err.message);
    }
}

#[test]
fn push_options_that_are_not_an_object_are_refused() {
    for options in [json!("force"), json!(true), json!([1])] {
        let err = parse_push_options(&[json!("s1"), options]).expect_err("not an object");

        assert_eq!(err.code, "invalid-argument");
    }
}

#[test]
fn a_valid_form_is_trimmed_at_the_title_and_verbatim_at_the_body() {
    let parsed = form(vec![
        json!("s1"),
        json!({ "title": "  Add x  ", "body": "  keeps\nits  space \n", "draft": true }),
    ])
    .unwrap();

    assert_eq!(
        parsed,
        PullRequestForm {
            title: "Add x".to_string(),
            body: "  keeps\nits  space \n".to_string(),
            draft: true,
        }
    );
}

#[test]
fn an_empty_body_is_allowed() {
    let parsed = form(vec![
        json!("s1"),
        json!({ "title": "t", "body": "", "draft": false }),
    ])
    .unwrap();

    assert_eq!(parsed.body, "");
}

#[test]
fn a_missing_form_or_one_that_is_not_an_object_is_refused() {
    for args in [
        vec![json!("s1")],
        vec![json!("s1"), Value::Null],
        vec![json!("s1"), json!("title")],
    ] {
        let err = form(args).expect_err("no form");

        assert_eq!(err.code, "invalid-argument");
        assert!(err.message.contains("title: string"), "{}", err.message);
    }
}

#[test]
fn each_missing_or_mistyped_field_is_refused() {
    for bad in [
        json!({ "body": "b", "draft": false }),
        json!({ "title": "t", "draft": false }),
        json!({ "title": "t", "body": "b" }),
        json!({ "title": 5, "body": "b", "draft": false }),
        json!({ "title": "t", "body": 5, "draft": false }),
        json!({ "title": "t", "body": "b", "draft": "yes" }),
    ] {
        let err = form(vec![json!("s1"), bad.clone()]).expect_err("bad field");

        assert_eq!(err.code, "invalid-argument", "{bad}");
    }
}

#[test]
fn a_blank_title_is_refused_after_trimming() {
    for title in ["", "   ", "\t\n"] {
        let err = form(vec![
            json!("s1"),
            json!({ "title": title, "body": "b", "draft": false }),
        ])
        .expect_err("blank title");

        assert!(err.message.contains("non-empty title"), "{title:?}");
    }
}

#[test]
fn a_title_of_exactly_the_cap_passes_and_one_more_is_refused() {
    let at_cap = "t".repeat(MAX_TITLE_LENGTH);
    let over = "t".repeat(MAX_TITLE_LENGTH + 1);

    assert!(form(vec![
        json!("s1"),
        json!({ "title": at_cap, "body": "", "draft": false })
    ])
    .is_ok());
    let err = form(vec![
        json!("s1"),
        json!({ "title": over, "body": "", "draft": false }),
    ])
    .expect_err("oversized title");
    assert!(err.message.contains("oversized title"));
}

#[test]
fn the_title_cap_counts_characters_not_bytes() {
    let multi_byte = "é".repeat(MAX_TITLE_LENGTH);

    assert!(multi_byte.len() > MAX_TITLE_LENGTH);
    assert!(form(vec![
        json!("s1"),
        json!({ "title": multi_byte, "body": "", "draft": false })
    ])
    .is_ok());
}

#[test]
fn a_body_of_exactly_the_cap_passes_and_one_more_byte_is_refused() {
    let at_cap = "b".repeat(MAX_BODY_LENGTH);
    let over = "b".repeat(MAX_BODY_LENGTH + 1);

    assert!(form(vec![
        json!("s1"),
        json!({ "title": "t", "body": at_cap, "draft": false })
    ])
    .is_ok());
    let err = form(vec![
        json!("s1"),
        json!({ "title": "t", "body": over, "draft": false }),
    ])
    .expect_err("oversized body");
    assert!(err.message.contains("oversized body"));
}

#[test]
fn a_flag_shaped_title_is_data_not_an_option() {
    let parsed = form(vec![
        json!("s1"),
        json!({ "title": "--web", "body": "--draft", "draft": false }),
    ])
    .unwrap();

    assert_eq!(
        (parsed.title.as_str(), parsed.body.as_str()),
        ("--web", "--draft")
    );
}

#[test]
fn a_second_request_for_the_same_session_is_busy_until_the_first_is_dropped() {
    let first = claim("claim-same-session").expect("first claim");

    let second = claim("claim-same-session").err().expect("second claim");
    assert_eq!(second.code, "worktree-busy");

    drop(first);
    assert!(claim("claim-same-session").is_ok());
}

#[test]
fn sessions_claim_independently() {
    let _a = claim("claim-session-a").expect("a");

    assert!(claim("claim-session-b").is_ok());
}

#[test]
fn a_push_failure_keeps_gits_code_so_the_panel_can_offer_a_lease() {
    let err = map_create_error(PrCreateError::Push(GitError::new(
        GitErrorCode::PushRejected,
        "rejected",
    )));

    assert_eq!(
        (err.code, err.message.as_str()),
        ("push-rejected", "rejected")
    );
}

#[test]
fn a_gh_failure_keeps_ghs_code() {
    let err = map_create_error(PrCreateError::Gh(GhError::new(
        GhErrorCode::NoGithubRemote,
        "no remote",
    )));

    assert_eq!(err.code, "no-github-remote");
}
