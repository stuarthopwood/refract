// The pure decision: when to notify, wait, force, or stay out of the way.
use super::{next_step_with, notice_text, State, Step};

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
fn below_the_threshold_nothing_happens() {
    assert_eq!(step(&State::default(), 0, true), Step::Idle);
    assert_eq!(step(&State::default(), 499, true), Step::Idle);
}

#[test]
fn the_notice_is_due_at_500_and_not_before() {
    assert_eq!(step(&State::default(), 500, true), Step::Notify);
}

#[test]
fn the_grace_counts_from_the_notice_not_from_500() {
    // Turned on mid-Conversation past 500: the notice fires at once and the grace starts there.
    assert_eq!(step(&State::default(), 540, true), Step::Notify);
    let state = notified(540);
    assert_eq!(step(&state, 639, true), Step::Wait);
    assert_eq!(step(&state, 640, true), Step::Force);
}

#[test]
fn between_the_notice_and_the_grace_the_agent_is_left_alone() {
    let state = notified(500);
    for calls in [500, 501, 599] {
        assert_eq!(step(&state, calls, true), Step::Wait, "{calls}");
    }
    assert_eq!(step(&state, 600, true), Step::Force);
    assert_eq!(step(&state, 750, true), Step::Force);
}

#[test]
fn force_is_never_chosen_without_a_notice() {
    assert_eq!(step(&State::default(), 600, true), Step::Notify);
}

#[test]
fn the_setting_off_means_no_notice_and_no_forced_handoff() {
    assert_eq!(step(&State::default(), 700, false), Step::Idle);
    assert_eq!(step(&notified(500), 700, false), Step::Idle);
}

#[test]
fn one_handoff_per_conversation_in_progress_done_or_failed_stands_down() {
    for state in [
        State {
            in_progress: true,
            ..notified(500)
        },
        State {
            done: true,
            ..notified(500)
        },
        State {
            failed: true,
            ..notified(500)
        },
    ] {
        assert_eq!(step(&state, 700, true), Step::Idle, "{state:?}");
    }
    let failed_before_notice = State {
        failed: true,
        ..State::default()
    };
    assert_eq!(step(&failed_before_notice, 700, true), Step::Idle);
}

#[test]
fn the_notice_states_the_count_and_the_grace_on_one_line() {
    let text = notice_text(512);
    assert!(text.starts_with("Long conversation:"), "{text}");
    assert!(text.contains("512"), "{text}");
    assert!(text.contains("100"), "{text}");
    assert!(text.contains("refract_handoff"), "{text}");
    assert!(!text.contains('\n'));
}
