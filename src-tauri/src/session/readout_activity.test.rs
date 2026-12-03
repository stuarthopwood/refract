use super::*;

fn refusal(settled: bool) -> Value {
    json!({
        "type": "prompt_result",
        "status": "error",
        "error": { "message": "Session cost cap reached", "code": "cost_cap" },
        "sessionSettled": settled,
    })
}

fn wire(state: &ActivityState) -> Value {
    let mut readout = json!({});
    state.write_into(&mut readout);
    readout
}

#[test]
fn a_cost_cap_refusal_raises_the_flag_and_reports_a_change() {
    let mut state = ActivityState::default();

    assert!(state.apply_frame("prompt_result", &refusal(false)));
    assert_eq!(wire(&state)["costCap"], json!(true));
    assert_eq!(wire(&state)["costCapCount"], json!(1));
}

#[test]
fn a_repeat_refusal_counts_and_reports_a_change_so_the_banner_can_return_after_a_raise() {
    let mut state = ActivityState::default();

    assert!(state.apply_frame("prompt_result", &refusal(false)));
    assert!(
        state.apply_frame("prompt_result", &refusal(false)),
        "the repeat is a change"
    );
    assert_eq!(wire(&state)["costCap"], json!(true));
    assert_eq!(wire(&state)["costCapCount"], json!(2));
}

#[test]
fn another_error_code_or_a_plain_string_error_is_not_a_cost_cap() {
    let mut state = ActivityState::default();
    let other = json!({ "status": "error", "error": { "code": "rate_limit" } });
    let plain = json!({ "status": "error", "error": "cost_cap" });

    assert!(!state.apply_frame("prompt_result", &other));
    assert!(!state.apply_frame("prompt_result", &plain));
    assert_eq!(wire(&state)["costCap"], json!(false));
    assert_eq!(wire(&state)["costCapCount"], json!(0));
}

#[test]
fn the_settle_that_follows_a_refusal_keeps_the_flag() {
    let mut state = ActivityState::default();
    state.apply_frame("prompt_result", &refusal(true));
    state.apply_frame("session_settled", &json!({}));

    assert_eq!(wire(&state)["costCap"], json!(true));
    assert_eq!(wire(&state)["costCapCount"], json!(1));
}

#[test]
fn the_next_turn_starting_clears_the_flag() {
    let mut state = ActivityState::default();
    state.apply_frame("prompt_result", &refusal(false));

    assert!(state.apply_frame("agent_start", &json!({})));
    assert_eq!(wire(&state)["costCap"], json!(false));
    assert_eq!(wire(&state)["costCapCount"], json!(0));
}

#[test]
fn a_new_conversation_or_process_exit_clears_the_flag() {
    let mut state = ActivityState::default();
    state.apply_frame("prompt_result", &refusal(false));

    assert!(state.reset_all());
    assert_eq!(wire(&state)["costCap"], json!(false));
    assert_eq!(wire(&state)["costCapCount"], json!(0));
}
