use super::*;

fn ok(stdout: &str) -> CommitMessage {
    parse_commit_message(stdout).expect("a usable message")
}

#[test]
fn a_subject_and_bullet_body_follow_the_marker() {
    let message = ok("\nGenerated commit message:\nfeat(ui): add a button\n\n- one\n- two\n");
    assert_eq!(message.subject, "feat(ui): add a button");
    assert_eq!(message.body, "- one\n- two");
}

#[test]
fn a_message_without_a_body_leaves_it_empty() {
    let message = ok("Generated commit message:\nfix: stop the leak\n");
    assert_eq!(message.subject, "fix: stop the leak");
    assert_eq!(message.body, "");
}

#[test]
fn the_last_marker_wins() {
    let message = ok("Generated commit message:\nfeat: old\nGenerated commit message:\nfix: new\n");
    assert_eq!(message.subject, "fix: new");
}

#[test]
fn progress_glyph_lines_before_and_after_the_marker_are_ignored() {
    let stdout =
        "\u{e0a0} Analysing\n\u{f013} Working\n\nGenerated commit message:\n\u{e0b0} noise\nfeat: real\n\n- body\n";
    let message = ok(stdout);
    assert_eq!(message.subject, "feat: real");
    assert_eq!(message.body, "- body");
}

#[test]
fn a_warnings_block_is_a_fallback_failure() {
    let stdout = "Warnings:\n- model gave up\n\nGenerated commit message:\nchore: update files\n";
    assert_eq!(
        parse_commit_message(stdout),
        Err(CommitMessageFailure::Fallback)
    );
}

#[test]
fn a_split_plan_is_a_failure() {
    let stdout = "Split commit plan (dry run):\nCommit 1:\nfeat: a\nChanges: a.rs (all)\n";
    assert_eq!(
        parse_commit_message(stdout),
        Err(CommitMessageFailure::SplitPlan)
    );
}

#[test]
fn output_without_the_marker_is_a_failure() {
    assert_eq!(
        parse_commit_message("No changes to commit.\n"),
        Err(CommitMessageFailure::NoMarker)
    );
}

#[test]
fn an_empty_or_unfilled_subject_is_a_placeholder() {
    for stdout in [
        "Generated commit message:\n\n\n",
        "Generated commit message:\nfeat:\n",
        "Generated commit message:\nfix(core):   \n",
        "Generated commit message:\n<summary>\n",
    ] {
        assert_eq!(
            parse_commit_message(stdout),
            Err(CommitMessageFailure::Placeholder),
            "{stdout:?}"
        );
    }
}

#[test]
fn a_subject_with_no_type_prefix_is_kept() {
    assert_eq!(
        ok("Generated commit message:\nTidy the docs\n").subject,
        "Tidy the docs"
    );
}

#[test]
fn stderr_validation_warnings_are_flagged() {
    assert!(stderr_flags_invalid_message(
        "Warning: generated message requires manual correction: Summary is empty\n"
    ));
    assert!(!stderr_flags_invalid_message(""));
}

#[test]
fn every_failure_has_a_user_message() {
    for failure in [
        CommitMessageFailure::NoMarker,
        CommitMessageFailure::Fallback,
        CommitMessageFailure::Placeholder,
        CommitMessageFailure::SplitPlan,
    ] {
        assert!(!failure.user_message().is_empty());
    }
}
