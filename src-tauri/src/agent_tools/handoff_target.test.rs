// Unit tests for `handoff_target`, loaded via `#[path]`.
use super::*;
use serde_json::json;

fn row(id: &str, kind: &str, name: &str) -> Session {
    serde_json::from_value(json!({
        "id": id,
        "kind": kind,
        "name": name,
        "createdAt": "2026-12-07T00:00:00.000Z",
        "lastActivityAt": "2026-12-07T00:00:00.000Z",
    }))
    .unwrap()
}

#[test]
fn the_personal_agent_refusal_names_it_by_its_live_name() {
    let rows = [
        row("me", "project", "work"),
        row("pa", "personal", "Skippy"),
    ];

    let refusal = check_target(&rows, "me", "pa").unwrap_err();
    assert_eq!(refusal, TargetRefusal::PersonalAgent);
    let err = refusal.tool_error(&rows, "pa");

    assert_eq!(err.code, INVALID_TARGET);
    assert_eq!(
        err.message,
        "Skippy (your Personal Agent) can't be changed with this tool."
    );
}

#[test]
fn an_unlisted_personal_agent_falls_back_to_the_generic_name() {
    let err = TargetRefusal::PersonalAgent.tool_error(&[], "pa");

    assert_eq!(
        err.message,
        "The Personal Agent (your Personal Agent) can't be changed with this tool."
    );
}
