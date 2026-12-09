// The tool's refusal rules with the threshold passed in, so no test reads the test-only override.
use super::refusal_at;
use crate::session::auto_handoff::State;

#[test]
fn below_the_threshold_it_is_refused_naming_both_numbers() {
    let reason = refusal_at(&State::default(), 499, true, 500).unwrap();

    assert!(reason.contains("500") && reason.contains("499"), "{reason}");
    assert!(refusal_at(&State::default(), 500, true, 500).is_none());
}

#[test]
fn the_threshold_is_the_one_passed_in() {
    assert!(refusal_at(&State::default(), 7, true, 7).is_none());
    assert!(refusal_at(&State::default(), 6, true, 7).is_some());
}

#[test]
fn it_is_refused_when_the_setting_is_off_even_past_the_threshold() {
    let reason = refusal_at(&State::default(), 900, false, 500).unwrap();

    assert!(reason.contains("off"), "{reason}");
}

#[test]
fn it_is_refused_while_a_handoff_is_in_progress() {
    let state = State {
        in_progress: true,
        ..State::default()
    };

    let reason = refusal_at(&state, 900, true, 500).unwrap();

    assert!(reason.contains("already in progress"), "{reason}");
}

#[test]
fn it_is_refused_once_the_conversation_already_handed_off() {
    let state = State {
        done: true,
        ..State::default()
    };

    let reason = refusal_at(&state, 900, true, 500).unwrap();

    assert!(reason.contains("already handed off"), "{reason}");
}

#[test]
fn after_a_failed_attempt_it_is_refused_and_points_at_hand_off_now() {
    let state = State {
        failed: true,
        ..State::default()
    };

    let reason = refusal_at(&state, 900, true, 500).unwrap();

    assert!(reason.contains("failed"), "{reason}");
    assert!(reason.contains("Hand off now"), "{reason}");
}
