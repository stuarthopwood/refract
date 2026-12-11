// Outcome rules of one automatic handoff: guard, carry-over, failure.
use super::{forced_summary, State};

#[test]
fn only_the_first_trigger_begins_a_handoff() {
    let mut state = State::default();
    assert!(state.begin());
    assert!(!state.begin(), "a second trigger while one runs is a no-op");
}

#[test]
fn a_finished_handoff_still_blocks_a_second_one_in_the_same_conversation() {
    let mut state = State::default();
    assert!(state.begin());
    state.finish_ok();
    assert!(!state.begin());
}

#[test]
fn a_failure_releases_the_guard_so_the_manual_hand_off_now_still_works_but_blocks_automatic_retry()
{
    let mut state = State::default();
    assert!(state.begin());
    state.finish_failed();
    assert!(!state.in_progress);
    assert!(state.failed, "no automatic retry in this Conversation");
    assert!(state.begin_manual(), "Hand off now stays available");
}

#[test]
fn a_failed_manual_hand_off_releases_the_claim_and_keeps_automatic_handoff_on() {
    let mut state = State::default();
    assert!(state.begin_manual());
    assert!(
        !state.begin(),
        "the claim is held while the manual run goes"
    );

    state.finish_manual_failed();

    assert!(!state.in_progress);
    assert!(
        !state.failed,
        "a manual failure must not stand automatic handoff down"
    );
    assert!(state.begin(), "the automatic handoff can still claim");
}

#[test]
fn a_conversation_reset_gives_the_new_conversation_a_clean_state() {
    let mut state = State {
        notified_at_calls: Some(500),
        ..State::default()
    };
    state.begin();
    state.finish_ok();
    state.reset();
    assert_eq!(state.notified_at_calls, None);
    assert!(state.begin());
}

#[test]
fn a_forced_handoff_marks_the_summary_and_an_agent_handoff_does_not() {
    let forced = forced_summary("the work", true);
    assert!(forced.contains("forced"), "{forced}");
    assert!(forced.contains("the work"));
    assert_eq!(forced_summary("the work", false), "the work");
}
