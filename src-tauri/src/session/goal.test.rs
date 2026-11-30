use super::*;
use serde_json::json;

fn goal_object(status: &str) -> Value {
    json!({
        "id": "g1",
        "objective": "count to 50",
        "status": status,
        "tokensUsed": 120,
        "timeUsedSeconds": 3,
        "createdAt": 1,
        "updatedAt": 2,
    })
}

fn wrapper(status: &str, enabled: bool) -> Value {
    json!({ "enabled": enabled, "mode": "active", "goal": goal_object(status) })
}

fn view(status: &str) -> Value {
    json!({
        "status": status,
        "objective": "count to 50",
        "tokensUsed": 120,
        "tokenBudget": null,
    })
}

#[test]
fn get_state_goal_shapes_map_to_the_view() {
    assert_eq!(
        state_from_value(Some(&wrapper("active", true))),
        Some(view("active"))
    );
    assert_eq!(
        state_from_value(Some(&wrapper("paused", false))),
        Some(view("paused"))
    );
    assert_eq!(
        state_from_value(Some(&wrapper("complete", false))),
        Some(view("complete"))
    );
}

#[test]
fn a_null_goal_clears_and_a_missing_field_claims_nothing() {
    assert_eq!(state_from_value(Some(&Value::Null)), Some(Value::Null));
    assert_eq!(state_from_value(None), None);
}

#[test]
fn a_wrapper_without_a_usable_goal_claims_nothing() {
    assert_eq!(state_from_value(Some(&json!({ "enabled": true }))), None);
    assert_eq!(
        state_from_value(Some(&json!({ "goal": { "status": "active" } }))),
        None
    );
}

#[test]
fn the_token_budget_is_carried_when_omp_sets_one() {
    let mut inner = goal_object("active");
    inner["tokenBudget"] = json!(5000);
    let frame = json!({ "type": "goal_updated", "goal": inner });

    let goal = state_from_frame("goal_updated", &frame).unwrap();

    assert_eq!(goal["tokenBudget"], json!(5000));
    assert_eq!(
        goal.as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect::<std::collections::BTreeSet<_>>(),
        ["objective", "status", "tokenBudget", "tokensUsed"]
            .into_iter()
            .collect()
    );
}

#[test]
fn a_goal_updated_frame_reads_its_inner_goal_and_pause_reads_paused() {
    let frame = json!({ "type": "goal_updated", "goal": goal_object("paused"), "state": wrapper("paused", false) });

    assert_eq!(
        state_from_frame("goal_updated", &frame),
        Some(view("paused"))
    );
}

#[test]
fn a_goal_updated_frame_with_a_null_goal_clears() {
    let frame = json!({ "type": "goal_updated", "goal": null });

    assert_eq!(state_from_frame("goal_updated", &frame), Some(Value::Null));
}

#[test]
fn unrelated_frames_claim_nothing() {
    let frame = json!({ "type": "agent_start", "goal": goal_object("active") });

    assert_eq!(state_from_frame("agent_start", &frame), None);
    assert_eq!(state_from_frame("goal_updated", &json!({})), None);
}

#[test]
fn only_a_changed_claim_is_emitted() {
    let mut state = State::default();

    assert!(state.changed(&Value::Null), "first claim always goes out");
    assert!(!state.changed(&Value::Null));
    assert!(state.changed(&view("active")));
    assert!(!state.changed(&view("active")));
    assert!(state.changed(&view("paused")));
}
