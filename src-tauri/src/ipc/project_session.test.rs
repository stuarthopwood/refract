// Unit tests for `project_session`, loaded via `#[path]`.
use super::*;
use serde_json::json;

fn row(kind: &str, name: &str) -> Session {
    serde_json::from_value(json!({
        "id": "s-1",
        "kind": kind,
        "name": name,
        "createdAt": "2026-12-07T00:00:00.000Z",
        "lastActivityAt": "2026-12-07T00:00:00.000Z",
    }))
    .unwrap()
}

#[test]
fn archiving_the_personal_agent_is_refused_by_its_live_name() {
    let err = refuse_if_personal(&row("personal", "Skippy")).unwrap_err();

    assert_eq!(err.code, "personal-agent-protected");
    assert_eq!(
        err.message,
        "Skippy (your Personal Agent) can't be archived or deleted."
    );
}

#[test]
fn a_project_session_is_not_refused() {
    assert!(refuse_if_personal(&row("project", "work")).is_ok());
}
