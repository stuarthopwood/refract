use super::*;

#[test]
fn should_hand_back_a_recorded_failure_once() {
    failures().insert(
        "failure-once".to_string(),
        IpcError::new("worktree-held", "A program holds it."),
    );

    let first = take_failure("failure-once").expect("the failure is kept until taken");

    assert_eq!(first.code, "worktree-held");
    assert_eq!(first.message, "A program holds it.");
    assert!(take_failure("failure-once").is_none());
}

#[test]
fn should_forget_an_old_failure_when_the_session_is_claimed_again() {
    failures().insert(
        "failure-stale".to_string(),
        IpcError::new("git-failed", "old"),
    );

    let _claim = claim("failure-stale").expect("not in flight");

    assert!(take_failure("failure-stale").is_none());
}
