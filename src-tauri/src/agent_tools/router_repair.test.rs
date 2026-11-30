use serde_json::json;

use super::*;
use crate::agent_tools::router::{UNKNOWN_ACTION, UNKNOWN_PANEL};

fn pr_call(number: serde_json::Value) -> Value {
    json!({ "panelId": "pull-request", "action": "open_pull_request", "input": { "number": number } })
}

#[test]
fn a_clean_call_is_planned_untouched() {
    let (planned, fixes) = plan_with_repair(INVOKE_PANEL_ACTION, &pr_call(json!(7))).unwrap();
    assert!(fixes.is_empty());
    assert!(matches!(planned, Plan::Invoke { .. }));
}

#[test]
fn a_numeric_string_in_a_panel_input_runs_with_the_repaired_input() {
    let (planned, fixes) = plan_with_repair(INVOKE_PANEL_ACTION, &pr_call(json!("7"))).unwrap();
    assert_eq!(planned.event_args()["input"], json!({ "number": 7 }));
    assert_eq!(fixes.len(), 1);
    assert_eq!(fixes[0].path, "input.number");
}

#[test]
fn a_stringified_input_object_is_parsed_and_then_checked() {
    let args = json!({
        "panelId": "pull-request",
        "action": "open_pull_request",
        "input": "{\"number\": \"9\"}"
    });
    let (planned, fixes) = plan_with_repair(INVOKE_PANEL_ACTION, &args).unwrap();
    assert_eq!(planned.event_args()["input"], json!({ "number": 9 }));
    assert_eq!(fixes.len(), 2);
}

#[test]
fn an_open_panel_call_repairs_its_open_input() {
    let args = json!({ "panelId": "git-changes", "input": "{\"path\": \"a.rs\"}" });
    let (planned, fixes) = plan_with_repair(OPEN_PANEL, &args).unwrap();
    assert_eq!(planned.event_args()["input"], json!({ "path": "a.rs" }));
    assert_eq!(fixes.len(), 1);
}

#[test]
fn a_case_different_enum_panel_id_in_open_panel_is_repaired() {
    let args = json!({ "panelId": "Git-Changes" });
    let (planned, fixes) = plan_with_repair(OPEN_PANEL, &args).unwrap();
    assert!(matches!(planned, Plan::Open { ref panel_id, .. } if panel_id == "git-changes"));
    assert_eq!(fixes[0].path, "arguments.panelId");
}

#[test]
fn a_mutating_action_plans_with_the_repaired_input_for_the_approval_card() {
    let args = json!({
        "panelId": "git-changes",
        "action": "stage_file",
        "input": "{\"path\": \"a.rs\"}"
    });
    let (planned, _) = plan_with_repair(INVOKE_PANEL_ACTION, &args).unwrap();
    assert!(planned.mutates());
    assert!(
        matches!(planned, Plan::Invoke { ref input, .. } if input == &json!({ "path": "a.rs" }))
    );
}

#[test]
fn an_unrepairable_call_returns_the_original_error() {
    let missing = json!({ "panelId": "pull-request", "action": "open_pull_request", "input": {} });
    let unknown_key = json!({
        "panelId": "pull-request",
        "action": "open_pull_request",
        "input": { "number": "7", "bogus": 1 }
    });
    for args in [missing, unknown_key] {
        let original = plan(INVOKE_PANEL_ACTION, &args).unwrap_err();
        let err = plan_with_repair(INVOKE_PANEL_ACTION, &args).unwrap_err();
        assert_eq!(err, original);
    }
}

#[test]
fn more_than_eight_fixes_return_the_original_error() {
    let args = json!({
        "panelId": "pull-request",
        "action": "open_pull_request",
        "input": "{\"number\": \"1\"}"
    });
    assert!(plan_with_repair(INVOKE_PANEL_ACTION, &args).is_ok());
    let ask = json!({ "questions": (0..9).map(|i| json!({
        "id": format!("q{i}"), "question": "?", "multi": "true",
        "options": [{ "label": "a", "recommended": "true" }]
    })).collect::<Vec<_>>() });
    let original = plan(ask_schema::ASK, &ask).unwrap_err();
    assert_eq!(
        plan_with_repair(ask_schema::ASK, &ask).unwrap_err(),
        original
    );
}

#[test]
fn ask_boolean_strings_are_repaired_but_a_missing_question_is_not() {
    let ok = json!({ "questions": [{
        "id": "a", "question": "Q?", "multi": "false",
        "options": [{ "label": "x", "recommended": "true" }]
    }] });
    let (planned, fixes) = plan_with_repair(ask_schema::ASK, &ok).unwrap();
    assert!(matches!(planned, Plan::Ask { .. }));
    assert_eq!(fixes.len(), 2);
    let missing =
        json!({ "questions": [{ "id": "a", "header": "Q?", "options": [{ "label": "x" }] }] });
    let err = plan_with_repair(ask_schema::ASK, &missing).unwrap_err();
    assert_eq!(err.code, INVALID_INPUT);
}

#[test]
fn session_tools_are_repaired_against_their_own_schema() {
    let (planned, fixes) = plan_with_repair(
        sessions::LIST_SESSIONS,
        &json!({ "include_archived": "true" }),
    )
    .unwrap();
    assert!(
        matches!(planned, Plan::Native { ref args, .. } if args == &json!({ "include_archived": true }))
    );
    assert_eq!(fixes.len(), 1);
}

#[test]
fn other_error_codes_and_foreign_tools_are_never_repaired() {
    let err = plan_with_repair(
        INVOKE_PANEL_ACTION,
        &json!({ "panelId": "nope", "action": "x" }),
    )
    .unwrap_err();
    assert_eq!(err.code, UNKNOWN_PANEL);
    let err = plan_with_repair(
        INVOKE_PANEL_ACTION,
        &json!({ "panelId": "pull-request", "action": "Open_Pull_Request" }),
    )
    .unwrap_err();
    assert_eq!(err.code, UNKNOWN_ACTION);
    let err = plan_with_repair("bash", &json!({ "x": "1" })).unwrap_err();
    assert_eq!(err.code, super::super::router::UNKNOWN_TOOL);
}
