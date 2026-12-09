// The setting's reach and the test-only threshold override.
use super::{next_step_at, next_step_with, threshold, State, Step};
use crate::omp::token_guard::counter::AUTO_HANDOFF_CALLS;

const THRESHOLD: u32 = 500;

fn step(state: &State, calls: u32, setting_on: bool) -> Step {
    next_step_with(state, calls, setting_on, THRESHOLD)
}

fn notified(at: u32) -> State {
    State {
        notified_at_calls: Some(at),
        ..State::default()
    }
}

#[test]
fn with_the_setting_off_nothing_is_noticed_or_forced() {
    assert_eq!(step(&State::default(), 500, false), Step::Idle);
    assert_eq!(step(&notified(500), 700, false), Step::Idle);
}

#[test]
fn turning_the_setting_off_mid_conversation_stops_the_forced_handoff_at_once() {
    let state = notified(500);
    assert_eq!(step(&state, 640, true), Step::Force);
    assert_eq!(step(&state, 640, false), Step::Idle);
}

#[test]
fn a_conversation_that_began_with_the_setting_off_ignores_it_being_turned_on() {
    let state = State::for_conversation(false);
    assert_eq!(step(&state, 500, true), Step::Idle);
    assert_eq!(step(&state, 700, true), Step::Idle);
}

#[test]
fn a_conversation_that_began_with_the_setting_on_notifies_at_the_threshold() {
    assert_eq!(
        step(&State::for_conversation(true), 500, true),
        Step::Notify
    );
}

#[test]
fn the_next_conversation_picks_the_setting_up_afresh() {
    let mut state = State::for_conversation(false);
    state.reset();
    assert_eq!(
        step(&State::for_conversation(true), 500, true),
        Step::Notify
    );
    assert_eq!(step(&State::default(), 500, true), Step::Notify);
}

#[test]
fn a_forced_handoff_never_runs_while_a_turn_is_running() {
    let state = notified(500);
    assert_eq!(next_step_at(&state, 640, true, false), Step::Force);
    assert_eq!(next_step_at(&state, 640, true, true), Step::Wait);
}

#[test]
fn the_threshold_override_is_honoured_in_a_debug_build() {
    assert_eq!(threshold(true, Some("7")), 7);
}

#[test]
fn the_threshold_override_is_ignored_in_a_release_build() {
    assert_eq!(threshold(false, Some("7")), AUTO_HANDOFF_CALLS);
}

#[test]
fn an_unusable_override_falls_back_to_the_default_even_in_debug() {
    for bad in [None, Some(""), Some("abc"), Some("-3"), Some("0")] {
        assert_eq!(threshold(true, bad), AUTO_HANDOFF_CALLS, "{bad:?}");
    }
}
