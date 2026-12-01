// Tests for `pr_create.rs`: route choice, argv shape, URL parsing and `gh stack` failure mapping.
// Argv values are asserted as single entries because no shell ever sees them.

use super::*;

fn ready() -> Result<GhStackState, GhError> {
    Ok(GhStackState::Ready)
}

#[test]
fn the_stack_route_needs_the_setting_ready_gh_stack_and_an_available_repository() {
    assert_eq!(pr_route(true, &ready(), false), Route::Stack);
}

#[test]
fn the_setting_off_is_the_plain_route() {
    assert_eq!(pr_route(false, &ready(), false), Route::Plain);
}

#[test]
fn a_missing_or_outdated_gh_stack_is_the_plain_route() {
    assert_eq!(
        pr_route(true, &Ok(GhStackState::Missing), false),
        Route::Plain
    );
    assert_eq!(
        pr_route(true, &Ok(GhStackState::Outdated), false),
        Route::Plain
    );
}

#[test]
fn a_failed_stack_probe_is_the_plain_route() {
    let probe = Err(GhError::new(GhErrorCode::Timeout, "slow"));

    assert_eq!(pr_route(true, &probe, false), Route::Plain);
}

#[test]
fn a_repository_marked_unavailable_is_the_plain_route_even_when_everything_else_is_ready() {
    assert_eq!(pr_route(true, &ready(), true), Route::Plain);
}

#[test]
fn a_ready_submit_asks_for_open_pull_requests_because_auto_makes_drafts() {
    assert_eq!(
        stack_submit_argv(false),
        ["stack", "submit", "--auto", "--open"]
    );
}

#[test]
fn a_draft_submit_leaves_out_open() {
    assert_eq!(stack_submit_argv(true), ["stack", "submit", "--auto"]);
}

#[test]
fn init_names_the_base_and_the_branch() {
    assert_eq!(
        stack_init_argv("main", "feat/x"),
        ["stack", "init", "--base", "main", "feat/x"]
    );
}

#[test]
fn a_branch_that_looks_like_a_flag_stays_one_init_entry() {
    let argv = stack_init_argv("main", "--adopt-everything");

    assert_eq!(argv.len(), 5);
    assert_eq!(argv[4], "--adopt-everything");
}

#[test]
fn create_passes_head_base_title_and_body_in_order() {
    assert_eq!(
        pr_create_argv("feat/x", "main", "Add x", "Does x", false),
        [
            "pr", "create", "--head", "feat/x", "--base", "main", "--title", "Add x", "--body",
            "Does x"
        ]
    );
}

#[test]
fn a_draft_create_appends_the_draft_flag() {
    let argv = pr_create_argv("feat/x", "main", "Add x", "Does x", true);

    assert_eq!(argv.last().map(String::as_str), Some("--draft"));
    assert_eq!(argv.len(), 11);
}

#[test]
fn a_title_and_body_that_look_like_flags_each_stay_one_argv_entry() {
    let argv = pr_create_argv("feat/x", "main", "--web", "--title evil\n--draft", false);

    assert_eq!(argv.len(), 10);
    assert_eq!(argv[7], "--web");
    assert_eq!(argv[9], "--title evil\n--draft");
    assert!(!argv.contains(&"--draft".to_string()));
}

#[test]
fn quotes_unicode_and_newlines_pass_through_unchanged() {
    let body = "Line one \"quoted\" 100%\n\nÜber café ☕ $(whoami) `id`";

    let argv = pr_create_argv("b", "main", "t", body, false);

    assert_eq!(argv[9], body);
}

#[test]
fn edit_names_the_number_then_the_title_and_body() {
    assert_eq!(
        pr_edit_argv(42, "New title", "New body"),
        [
            "pr",
            "edit",
            "42",
            "--title",
            "New title",
            "--body",
            "New body"
        ]
    );
}

#[test]
fn an_edit_title_that_looks_like_a_flag_stays_one_entry() {
    let argv = pr_edit_argv(7, "--add-reviewer someone", "b");

    assert_eq!(argv.len(), 7);
    assert_eq!(argv[4], "--add-reviewer someone");
}

#[test]
fn the_lookup_filters_to_open_pull_requests_of_the_repository_for_one_branch() {
    let repo = RepoRef {
        owner: "acme".to_string(),
        name: "widgets".to_string(),
    };

    let argv = pr_lookup_argv(&repo, "feat/x");

    assert_eq!(&argv[..4], ["pr", "list", "--repo", "acme/widgets"]);
    assert!(argv.windows(2).any(|pair| pair == ["--head", "feat/x"]));
    assert!(argv.windows(2).any(|pair| pair == ["--state", "open"]));
    assert!(argv.iter().any(|arg| arg.contains("isCrossRepository")));
}

#[test]
fn the_last_non_empty_line_is_the_pull_request_url() {
    let stdout = "Creating pull request for feat/x into main in acme/widgets\n\nhttps://github.com/acme/widgets/pull/57\n\n";

    assert_eq!(
        parse_created_url(stdout),
        Some(CreatedPullRequest {
            number: 57,
            url: "https://github.com/acme/widgets/pull/57".to_string(),
        })
    );
}

#[test]
fn a_trailing_slash_is_dropped_from_the_url() {
    let created = parse_created_url("https://github.com/acme/widgets/pull/9/").expect("url");

    assert_eq!(
        (created.number, created.url.as_str()),
        (9, "https://github.com/acme/widgets/pull/9")
    );
}

#[test]
fn an_http_url_is_not_trusted() {
    assert_eq!(
        parse_created_url("http://github.com/acme/widgets/pull/9"),
        None
    );
}

#[test]
fn a_last_line_that_is_not_a_pull_request_url_is_none() {
    assert_eq!(parse_created_url("https://github.com/acme/widgets"), None);
    assert_eq!(
        parse_created_url("https://github.com/acme/widgets/pull/new"),
        None
    );
    assert_eq!(parse_created_url("a pull request was created"), None);
}

#[test]
fn empty_or_blank_output_has_no_url() {
    assert_eq!(parse_created_url(""), None);
    assert_eq!(parse_created_url("  \n\n \n"), None);
}

#[test]
fn an_url_earlier_in_the_output_is_not_used_when_the_last_line_is_something_else() {
    let stdout = "https://github.com/acme/widgets/pull/3\nwarning: something";

    assert_eq!(parse_created_url(stdout), None);
}

#[test]
fn the_lookup_skips_a_fork_pull_request_that_shares_the_branch_name() {
    let json = r#"[
        {"number": 1, "url": "https://github.com/fork/widgets/pull/1", "isCrossRepository": true},
        {"number": 2, "url": "https://github.com/acme/widgets/pull/2", "isCrossRepository": false}
    ]"#;

    assert_eq!(parse_open_pull_request(json).map(|pr| pr.number), Some(2));
}

#[test]
fn a_lookup_with_only_fork_pull_requests_or_bad_json_finds_none() {
    let only_fork =
        r#"[{"number": 1, "url": "https://github.com/f/w/pull/1", "isCrossRepository": true}]"#;

    assert_eq!(parse_open_pull_request(only_fork), None);
    assert_eq!(parse_open_pull_request("[]"), None);
    assert_eq!(parse_open_pull_request("not json"), None);
}

fn failed(code: i32, stderr: &str, stdout: &str) -> GhError {
    match map_stack_failure(code, stderr, stdout) {
        StackFailure::Failed(err) => err,
        StackFailure::Unavailable => panic!("exit {code} was expected to be final"),
    }
}

#[test]
fn exit_nine_hands_over_to_the_plain_route() {
    assert!(matches!(
        map_stack_failure(9, "stacks are not enabled", ""),
        StackFailure::Unavailable
    ));
}

#[test]
fn a_rebase_conflict_is_final_and_keeps_ghs_words() {
    let err = failed(3, "rebase conflict in a.txt", "");

    assert_eq!(err.code, GhErrorCode::GhFailed);
    assert_eq!(err.message, "rebase conflict in a.txt");
}

#[test]
fn a_branch_in_several_stacks_is_final() {
    let err = failed(6, "", "branch is in 2 stacks");

    assert_eq!(err.code, GhErrorCode::GhFailed);
    assert_eq!(err.message, "branch is in 2 stacks");
}

#[test]
fn a_final_failure_with_no_output_has_a_fixed_message() {
    assert_eq!(failed(3, "", "").message, "gh stack failed.");
}

#[test]
fn any_other_exit_goes_through_the_shared_gh_mapping() {
    assert_eq!(
        failed(1, "API rate limit exceeded", "").code,
        GhErrorCode::RateLimited
    );
    assert_eq!(
        failed(
            1,
            "To get started with GitHub CLI, please run: gh auth login",
            ""
        )
        .code,
        GhErrorCode::GhUnavailable
    );
    assert_eq!(failed(1, "boom", "").code, GhErrorCode::GithubFailed);
}

#[test]
fn a_repository_with_no_github_remote_is_named_as_such() {
    let err = failed(
        1,
        "none of the git remotes configured for this repository point to a known GitHub host",
        "",
    );

    assert_eq!(err.code, GhErrorCode::NoGithubRemote);
}
