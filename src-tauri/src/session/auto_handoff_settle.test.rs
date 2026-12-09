// What a settled turn does about the handoff when the agent called `refract_handoff`.
use super::{at_settle_with, Settle, State};

const THRESHOLD: u32 = 500;

fn at_settle(state: &State, calls: u32, setting_on: bool, mid_turn: bool) -> Settle {
    at_settle_with(state, calls, setting_on, mid_turn, THRESHOLD)
}

fn requested() -> State {
    State {
        tool_requested: true,
        ..State::default()
    }
}

#[test]
fn a_tool_request_runs_the_handoff_unforced_even_before_the_notice_threshold() {
    assert_eq!(
        at_settle(&requested(), 3, true, false),
        Settle::Run { forced: false }
    );
}

#[test]
fn a_tool_request_wins_over_a_forced_handoff_that_is_due() {
    let state = State {
        notified_at_calls: Some(500),
        ..requested()
    };
    assert_eq!(
        at_settle(&state, 700, true, false),
        Settle::Run { forced: false }
    );
}

#[test]
fn a_tool_request_waits_for_a_quiet_settle() {
    assert_eq!(at_settle(&requested(), 3, true, true), Settle::Nothing);
}

#[test]
fn a_tool_request_is_dropped_when_the_setting_is_off() {
    assert_eq!(at_settle(&requested(), 700, false, false), Settle::Nothing);
}

#[test]
fn a_tool_request_never_starts_a_second_or_a_failed_handoff() {
    for state in [
        State {
            in_progress: true,
            ..requested()
        },
        State {
            done: true,
            ..requested()
        },
        State {
            failed: true,
            ..requested()
        },
        State {
            off_at_start: true,
            ..requested()
        },
    ] {
        assert_eq!(at_settle(&state, 700, true, false), Settle::Nothing);
    }
}

#[test]
fn without_a_request_the_count_decides() {
    assert_eq!(
        at_settle(&State::default(), 500, true, false),
        Settle::Notify
    );
    assert_eq!(
        at_settle(&State::default(), 499, true, false),
        Settle::Nothing
    );
    let notified = State {
        notified_at_calls: Some(500),
        ..State::default()
    };
    assert_eq!(
        at_settle(&notified, 600, true, false),
        Settle::Run { forced: true }
    );
    assert_eq!(at_settle(&notified, 600, true, true), Settle::Nothing);
}
