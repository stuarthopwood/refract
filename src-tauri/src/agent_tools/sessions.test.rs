use super::*;

fn repos() -> Vec<(String, String)> {
    vec![
        ("r1".into(), "Refract".into()),
        ("r2".into(), "Other".into()),
    ]
}

fn s(id: &str, repo: &str, status: &str, at: &str) -> Value {
    json!({
        "id": id, "kind": "project", "name": format!("name-{id}"), "repositoryId": repo,
        "branch": format!("b-{id}"), "status": status, "archivedAt": null,
        "lastActivityAt": at
    })
}

#[test]
fn status_vocabulary_maps_each_state() {
    assert_eq!(status_of(&json!({"status": "working"})).0, "working");
    assert_eq!(
        status_of(&json!({"status": "needs-you"})).0,
        "waiting-for-approval"
    );
    assert_eq!(status_of(&json!({"status": "idle"})).0, "idle");
    assert_eq!(
        status_of(&json!({"status": "idle", "pause": "paused"})).0,
        "paused"
    );
    assert_eq!(
        status_of(&json!({"status": "working", "pause": "pausing"})).0,
        "working"
    );
    assert_eq!(
        status_of(&json!({"status": "stopped", "pause": "paused"})).0,
        "paused"
    );
}

#[test]
fn stopped_carries_its_reason() {
    for reason in [
        "agent-exited",
        "start-failed",
        "worktree-missing",
        "not-started",
    ] {
        let row = json!({"status": "stopped", "stopReason": reason});
        assert_eq!(status_of(&row), ("stopped", Some(reason)));
    }
}

#[test]
fn stop_on_request_wins_over_not_started() {
    let row = json!({
        "status": "stopped", "stopReason": "not-started", "stoppedOnRequestConversation": "c1"
    });
    assert_eq!(status_of(&row), ("stopped", Some("stopped-on-request")));
}

#[test]
fn unknown_stop_reason_reads_as_agent_exited() {
    let row = json!({"status": "stopped", "stopReason": "weird"});
    assert_eq!(status_of(&row).1, Some("agent-exited"));
}

#[test]
fn list_leaves_archived_out_unless_asked() {
    let mut archived = s("a", "r1", "idle", "2026-01-01");
    archived["archivedAt"] = "2026-01-02".into();
    let all = [archived, s("b", "r1", "idle", "2026-01-03")];
    let plain = list_value(&all, &repos(), "x", None, false, false).unwrap();
    assert_eq!(plain["total"], 1);
    let with = list_value(&all, &repos(), "x", None, true, false).unwrap();
    assert_eq!(with["total"], 2);
    assert_eq!(with["sessions"][1]["archived"], true);
}

#[test]
fn list_filters_by_project_id_or_name_and_rejects_unknown() {
    let all = [s("a", "r1", "idle", "1"), s("b", "r2", "idle", "2")];
    for key in ["r2", "other"] {
        let out = list_value(&all, &repos(), "x", Some(key), false, false).unwrap();
        assert_eq!(out["total"], 1);
        assert_eq!(out["sessions"][0]["id"], "b");
    }
    let err = list_value(&all, &repos(), "x", Some("nope"), false, false).unwrap_err();
    assert_eq!(err.code, UNKNOWN_PROJECT);
}

#[test]
fn list_marks_self_and_hidden_and_sorts_newest_first() {
    let mut hidden = s("h", "r1", "idle", "2026-01-01");
    hidden["hiddenAt"] = "t".into();
    let all = [hidden, s("me", "r1", "working", "2026-02-01")];
    let out = list_value(&all, &repos(), "me", None, false, false).unwrap();
    assert_eq!(out["sessions"][0]["id"], "me");
    assert_eq!(out["sessions"][0]["self"], true);
    assert_eq!(out["sessions"][1]["hidden"], true);
    assert!(out["sessions"][1].get("self").is_none());
    assert!(out["sessions"][0].get("pullRequest").is_none());
}

#[test]
fn list_trim_keeps_the_callers_row_and_reports_truncation() {
    let mut all: Vec<Value> = (0..200)
        .map(|i| {
            s(
                &format!("s{i:03}"),
                "r1",
                "idle",
                &format!("2026-03-{:02}", 1 + i % 28),
            )
        })
        .collect();
    all.push(s("me", "r1", "idle", "2000-01-01"));
    let out = list_value(&all, &repos(), "me", None, false, false).unwrap();
    assert!(out.to_string().len() <= MAX_RESULT_BYTES);
    assert_eq!(out["truncated"], true);
    assert_eq!(out["total"], 201);
    assert!(out["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["id"] == "me" && r["self"] == true));
}

#[test]
fn status_value_has_reason_only_when_stopped_and_passes_the_pr_through() {
    let running = status_value(
        &s("a", "r1", "idle", "t"),
        &repos(),
        json!({"number": 7, "url": "u"}),
    );
    assert!(running.get("stopReason").is_none());
    assert_eq!(running["pullRequest"]["number"], 7);
    assert_eq!(running["project"]["name"], "Refract");
    let mut stopped = s("b", "r1", "stopped", "t");
    stopped["stopReason"] = "agent-exited".into();
    let out = status_value(&stopped, &repos(), Value::Null);
    assert_eq!(out["stopReason"], "agent-exited");
    assert!(out["pullRequest"].is_null());
}

#[test]
fn parent_id_is_on_list_rows_and_status_only_when_set() {
    let mut child = s("kid", "r1", "idle", "t");
    child["parentSessionId"] = "mum".into();
    let all = [child.clone(), s("mum", "r1", "idle", "t")];
    let listed = list_value(&all, &repos(), "mum", None, false, false).unwrap();
    let rows = listed["sessions"].as_array().unwrap();
    let find = |id: &str| rows.iter().find(|r| r["id"] == id).unwrap();
    assert_eq!(find("kid")["parentId"], "mum");
    assert!(find("mum").get("parentId").is_none());
    assert_eq!(
        status_value(&child, &repos(), Value::Null)["parentId"],
        "mum"
    );
    let root = status_value(&s("mum", "r1", "idle", "t"), &repos(), Value::Null);
    assert!(root.get("parentId").is_none());
}

#[test]
fn the_create_update_and_end_tools_are_checked_against_their_own_schemas() {
    let mut tools = vec![CREATE_SESSION, UPDATE_SESSION];
    tools.extend(super::super::sessions_end::EndTool::ALL.map(|t| t.name()));
    tools.extend(super::super::sessions_conversations::ConvTool::ALL.map(|t| t.name()));
    for tool in tools {
        assert!(is_session_tool(tool), "{tool}");
        assert!(!description(tool).is_empty(), "{tool}");
        let err = check_args(tool, &json!({ "bogus": 1 })).unwrap_err();
        assert_eq!(err.code, INVALID_INPUT, "{tool}");
    }
    assert!(check_args(CREATE_SESSION, &json!({ "prompt": "go" })).is_ok());
    assert!(
        is_session_tool(super::super::handoff_tool_schema::REFRACT_HANDOFF),
        "refract_handoff is routed like the other session tools"
    );
}

#[test]
fn unknown_arguments_are_invalid_input() {
    assert_eq!(
        check_args(LIST_SESSIONS, &json!({"bogus": 1}))
            .unwrap_err()
            .code,
        INVALID_INPUT
    );
    assert_eq!(
        check_args(GET_SESSION_STATUS, &json!({})).unwrap_err().code,
        INVALID_INPUT
    );
    assert!(check_args(LIST_SESSIONS, &json!({"include_archived": true})).is_ok());
}

#[test]
fn wrong_typed_arguments_are_invalid_input() {
    for (tool, args) in [
        (LIST_SESSIONS, json!({"project": 5})),
        (LIST_SESSIONS, json!({"include_archived": "yes"})),
        (LIST_SESSIONS, json!([])),
        (GET_SESSION_STATUS, json!({"id": 7})),
        (SEND_SESSION_MESSAGE, json!({"id": "a", "text": 1})),
    ] {
        assert_eq!(
            check_args(tool, &args).unwrap_err().code,
            INVALID_INPUT,
            "{args}"
        );
    }
}

#[test]
fn the_send_description_tells_the_model_the_message_is_peer_input() {
    let text = description(SEND_SESSION_MESSAGE);
    assert!(text.contains("own approval mode"));
    assert!(text.contains("peer Session, not from the developer"));
}

#[test]
fn the_send_description_says_a_busy_target_is_steered_not_queued() {
    let text = description(SEND_SESSION_MESSAGE);
    assert!(text.contains("steered into the turn in progress"));
    assert!(text.contains("steered into the turn in progress when the target is working"));
}

#[test]
fn the_descriptions_tell_the_model_how_to_spot_and_reach_the_personal_agent() {
    let list = description(LIST_SESSIONS);
    assert!(list.contains("personal: true"));
    assert!(list.contains("Personal Agent"));
    let send = description(SEND_SESSION_MESSAGE);
    assert!(send.contains("Personal Agent"));
    assert!(send.contains("personal: true"));
    assert!(send.contains("A stopped Session is not started"));
}

fn personal_row() -> Value {
    let mut row = s("pa", "", "idle", "2026-05-01");
    row["kind"] = "personal".into();
    row["repositoryId"] = Value::Null;
    row
}

fn across_projects() -> Vec<Value> {
    let mut archived = s("old", "r2", "idle", "2026-01-01");
    archived["archivedAt"] = "2026-01-02".into();
    vec![
        s("a", "r1", "idle", "2026-02-01"),
        s("b", "r2", "working", "2026-03-01"),
        archived,
        personal_row(),
    ]
}

#[test]
fn a_personal_caller_lists_every_project_and_never_its_own_row() {
    let all = across_projects();
    let out = list_value(&all, &repos(), "pa", None, false, false).unwrap();
    let ids: Vec<&str> = out["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["b", "a"]);
    assert!(out["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r.get("self").is_none()));
}

#[test]
fn a_personal_caller_keeps_the_project_filter_and_include_archived() {
    let all = across_projects();
    let one = list_value(&all, &repos(), "pa", Some("other"), false, false).unwrap();
    assert_eq!(one["total"], 1);
    assert_eq!(one["sessions"][0]["id"], "b");
    let with = list_value(&all, &repos(), "pa", Some("r2"), true, false).unwrap();
    assert_eq!(with["total"], 2);
    let err = list_value(&all, &repos(), "pa", Some("nope"), false, false).unwrap_err();
    assert_eq!(err.code, UNKNOWN_PROJECT);
}

#[test]
fn a_project_caller_lists_as_before_when_the_switch_is_off() {
    let all = across_projects();
    let out = list_value(&all, &repos(), "a", None, false, false).unwrap();
    assert_eq!(out["total"], 2);
    assert_eq!(out["sessions"][1]["self"], true);
    assert!(out.to_string().contains("\"b\""));
    assert!(!out.to_string().contains("\"pa\""));
}

#[test]
fn a_project_caller_sees_the_personal_row_when_the_switch_is_on() {
    let all = across_projects();
    let out = list_value(&all, &repos(), "a", None, false, true).unwrap();
    assert_eq!(out["total"], 3);
    let rows = out["sessions"].as_array().unwrap();
    let personal = rows.iter().find(|r| r["id"] == "pa").unwrap();
    assert_eq!(personal["personal"], true);
    assert_eq!(personal["name"], "name-pa");
    assert!(personal["project"].is_null());
    assert_eq!(personal["status"], "idle");
    assert_eq!(personal["archived"], false);
    assert_eq!(rows[0]["id"], "pa", "rows stay newest-activity first");
    assert!(rows
        .iter()
        .filter(|r| r["id"] != "pa")
        .all(|r| r.get("personal").is_none()));
}

#[test]
fn a_personal_caller_never_lists_itself_even_when_the_switch_is_on() {
    let all = across_projects();
    let out = list_value(&all, &repos(), "pa", None, false, true).unwrap();
    let ids: Vec<&str> = out["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["b", "a"]);
}

#[test]
fn a_project_filter_leaves_the_projectless_personal_row_out() {
    let all = across_projects();
    let out = list_value(&all, &repos(), "a", Some("r1"), false, true).unwrap();
    assert_eq!(out["total"], 1);
    assert!(!out.to_string().contains("\"pa\""));
}

#[test]
fn a_row_of_missing_or_unknown_kind_stays_hidden_with_the_switch_on() {
    let mut missing = personal_row();
    missing.as_object_mut().unwrap().remove("kind");
    let mut unknown = personal_row();
    unknown["kind"] = "mystery".into();
    for row in [missing, unknown] {
        let all = [row, s("a", "r1", "idle", "2026-02-01")];
        let out = list_value(&all, &repos(), "a", None, false, true).unwrap();
        assert_eq!(out["total"], 1);
        assert!(!out.to_string().contains("\"pa\""));
    }
}

#[test]
fn status_reaches_a_session_in_any_project_but_never_the_personal_agent() {
    let all = across_projects();
    for id in ["a", "b", "old"] {
        assert_eq!(find_listed(&all, id).unwrap()["id"], id);
    }
    for id in ["pa", "ghost"] {
        assert_eq!(find_listed(&all, id).unwrap_err().code, NOT_FOUND, "{id}");
    }
}

#[test]
fn a_row_with_a_missing_or_unknown_kind_counts_as_personal() {
    let mut missing = s("m", "r1", "idle", "2026-04-01");
    missing.as_object_mut().unwrap().remove("kind");
    let mut unknown = s("u", "r1", "idle", "2026-04-01");
    unknown["kind"] = "mystery".into();
    for row in [&missing, &unknown] {
        assert!(is_personal(row), "{row}");
    }
    assert!(!is_personal(&s("p", "r1", "idle", "2026-04-01")));
    let all = [missing, s("p", "r1", "idle", "2026-04-01")];
    assert_eq!(find_listed(&all, "m").unwrap_err().code, NOT_FOUND);
    let out = list_value(&all, &repos(), "p", None, false, false).unwrap();
    assert_eq!(out["total"], 1);
}
