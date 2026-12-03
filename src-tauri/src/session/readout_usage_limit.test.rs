use super::*;
use crate::session::readout::{build_readout_value, State};

#[test]
fn a_wrap_up_limit_keeps_stage_reset_and_allowance() {
    let limit = parse_usage_limit(&json!({
        "stage": "low_priority",
        "resetsAtSec": 1770000000,
        "allowanceLeftPercent": 62
    }))
    .unwrap();
    assert_eq!(
        limit.to_json(),
        json!({ "stage": "low_priority", "resetsAtSec": 1770000000, "allowanceLeftPercent": 62.0 })
    );
}

#[test]
fn an_allowance_is_left_out_when_omp_does_not_send_one() {
    let limit =
        parse_usage_limit(&json!({ "stage": "wrap_up", "resetsAtSec": 1770000000 })).unwrap();
    assert!(limit.to_json().get("allowanceLeftPercent").is_none());
}

#[test]
fn an_absent_or_malformed_limit_hides_the_chip() {
    for value in [
        Value::Null,
        json!({}),
        json!({ "stage": "wrap_up" }),
        json!({ "stage": "", "resetsAtSec": 1 }),
        json!({ "stage": "wrap_up", "resetsAtSec": "soon" }),
    ] {
        assert_eq!(parse_usage_limit(&value), None);
    }
}

#[test]
fn the_readout_carries_the_limit_and_nulls_it_when_none() {
    let mut state = State::default();
    let none = build_readout_value(&state, Value::Null, Value::Null, None);
    assert_eq!(none["usageLimit"], Value::Null);
    state.usage_limit = parse_usage_limit(&json!({ "stage": "wrap_up", "resetsAtSec": 5 }));
    let some = build_readout_value(&state, Value::Null, Value::Null, None);
    assert_eq!(
        some["usageLimit"],
        json!({ "stage": "wrap_up", "resetsAtSec": 5 })
    );
}
