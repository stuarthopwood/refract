// `refract_handoff`: refusals, input bounds, and the router arm.
use serde_json::json;

use super::refusal_at;
use crate::agent_tools::handoff_tool_schema::{check_args, REFRACT_HANDOFF};
use crate::agent_tools::router::{self, INVALID_INPUT};
use crate::session::auto_handoff::State;

const THRESHOLD: u32 = 500;

fn refusal(state: &State, calls: u32, setting_on: bool) -> Option<String> {
    refusal_at(state, calls, setting_on, THRESHOLD)
}

fn at_threshold() -> State {
    State {
        notified_at_calls: Some(500),
        ..State::default()
    }
}

#[test]
fn it_is_refused_with_a_reason_below_the_threshold() {
    let reason = refusal(&State::default(), 499, true).expect("refused");
    assert!(reason.contains("500"), "{reason}");
    assert!(refusal(&State::default(), 500, true).is_none());
}

#[test]
fn it_is_refused_when_the_setting_is_off_even_past_the_threshold() {
    let reason = refusal(&at_threshold(), 650, false).expect("refused");
    assert!(reason.contains("Automatic handoff is off"), "{reason}");
}

#[test]
fn a_second_call_is_refused_while_one_is_in_progress_or_after_it_is_done() {
    let in_progress = State {
        in_progress: true,
        ..at_threshold()
    };
    assert!(refusal(&in_progress, 650, true)
        .unwrap()
        .contains("already in progress"));
    let done = State {
        done: true,
        ..at_threshold()
    };
    assert!(refusal(&done, 650, true)
        .unwrap()
        .contains("already handed off"));
}

#[test]
fn a_summary_of_one_to_twelve_thousand_characters_is_accepted() {
    assert_eq!(check_args(&json!({ "summary": "x" })).unwrap(), "x");
    let longest = "é".repeat(12_000);
    assert_eq!(check_args(&json!({ "summary": longest })).unwrap(), longest);
}

#[test]
fn empty_over_long_extra_property_and_non_object_input_are_invalid() {
    let too_long = "x".repeat(12_001);
    for args in [
        json!({ "summary": "" }),
        json!({ "summary": "   " }),
        json!({ "summary": too_long }),
        json!({ "summary": "ok", "sessionId": "other" }),
        json!({}),
        json!({ "summary": 5 }),
        json!("summary"),
        json!(null),
        json!(["summary"]),
    ] {
        let err = check_args(&args).unwrap_err();
        assert_eq!(err.code, INVALID_INPUT, "{args}");
    }
}

#[test]
fn control_characters_are_stripped_but_newline_and_tab_stay() {
    let got = check_args(&json!({ "summary": "a\u{0007}b\nc\td\u{001b}" })).unwrap();
    assert_eq!(got, "ab\nc\td");
}

#[test]
fn the_router_plans_it_as_native_and_checks_the_input() {
    let plan = router::plan(REFRACT_HANDOFF, &json!({ "summary": "go" })).unwrap();
    assert!(matches!(plan, router::Plan::Native { .. }));
    let err = router::plan(REFRACT_HANDOFF, &json!({})).unwrap_err();
    assert_eq!(err.code, INVALID_INPUT);
}
