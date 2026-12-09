use super::*;

#[test]
fn root_sessions_get_the_session_tools_and_the_panel_tools() {
    let names = tools_for(ToolAccess::for_depth(1));
    assert_eq!(
        names,
        vec![
            "refract_list_panels",
            "refract_open_panel",
            "refract_invoke_panel_action",
            "refract_list_sessions",
            "refract_get_session_status",
            "refract_send_session_message",
            "refract_create_session",
            "refract_update_session",
            "refract_archive_session",
            "refract_unarchive_session",
            "refract_stop_session",
            "refract_pause_session",
            "refract_resume_session",
            "refract_delete_session",
            "refract_list_conversations",
            "refract_new_conversation",
            "refract_switch_conversation",
            "refract_checklist",
            "refract_ask",
            "refract_staff_names",
            "refract_handoff"
        ]
    );
    assert!(names.iter().all(|n| n.starts_with(TOOL_PREFIX)));
}

#[test]
fn every_depth_registers_every_session_tool() {
    for depth in [1, 2, 3] {
        let names = tools_for(ToolAccess::for_depth(depth));
        for tool in sessions::SESSION_TOOLS {
            assert!(names.contains(&tool), "depth {depth}: {tool}");
        }
        assert_eq!(host_tool_defs(ToolAccess::for_depth(depth)).len(), 21);
    }
}

#[test]
fn director_and_strict_launches_still_register_the_delegation_and_reporting_tools() {
    use crate::omp::director_tools::{allow_list, ToolProfile};
    let access = ToolAccess::for_depth(1);
    let required = [
        "refract_create_session",
        "refract_send_session_message",
        "refract_checklist",
        "refract_ask",
        "refract_staff_names",
    ];
    for profile in [
        ToolProfile::Standard,
        ToolProfile::Director { strict: false },
        ToolProfile::Director { strict: true },
    ] {
        // The host tools come from `tools_for`, not from `--tools`, so no profile may name or drop them.
        for tool in allow_list(profile).unwrap_or_default() {
            assert!(!tool.starts_with(TOOL_PREFIX), "{profile:?}: {tool}");
        }
        let names = tools_for(access);
        let defs = host_tool_defs(access);
        let rendered = overlay::render(access);
        for tool in required {
            assert!(names.contains(&tool), "{profile:?}: {tool}");
            assert!(
                defs.iter().any(|d| d["name"] == tool),
                "{profile:?}: {tool}"
            );
            assert!(rendered.contains(tool), "{profile:?}: {tool}");
        }
    }
}

#[test]
fn the_session_in_the_registry_decides_the_depth_it_is_launched_with() {
    use crate::store::registry::Session;
    let row = |id: &str, parent: Option<&str>| -> Session {
        serde_json::from_value(json!({
            "id": id, "repositoryId": "r", "name": id, "branch": id, "baseBranch": "main",
            "worktreePath": id, "sessionDir": null, "currentConversation": null,
            "lastMessageCount": null, "createdAt": "t", "lastActivityAt": "t",
            "archivedAt": null, "parentSessionId": parent
        }))
        .unwrap()
    };
    let rows = [row("a", None), row("b", Some("a")), row("c", Some("b"))];
    for (id, depth) in [("a", 1), ("b", 2), ("c", 3)] {
        assert_eq!(
            ToolAccess::for_session(&rows, id),
            ToolAccess::for_depth(depth),
            "{id}"
        );
    }
    assert_eq!(ToolAccess::for_session(&rows, "c").depth, 3);
}

#[test]
fn a_manager_is_registered_every_tool_but_the_question_tool() {
    let mut manager = ToolAccess::for_depth(2);
    manager.manager = true;
    let ordinary = tools_for(ToolAccess::for_depth(2));

    let names = tools_for(manager);

    assert!(!names.contains(&"refract_ask"));
    assert!(!overlay::render(manager).contains("refract_ask"));
    assert!(host_tool_defs(manager)
        .iter()
        .all(|d| d["name"] != "refract_ask"));
    let rest: Vec<_> = ordinary
        .into_iter()
        .filter(|t| *t != "refract_ask")
        .collect();
    assert_eq!(names, rest);
}

#[test]
fn the_row_flag_decides_which_launched_sessions_are_managers() {
    use crate::store::registry::Session;
    let row = |id: &str, manager: bool| -> Session {
        serde_json::from_value(json!({
            "id": id, "repositoryId": "r", "name": id, "branch": id, "baseBranch": "main",
            "worktreePath": id, "sessionDir": null, "currentConversation": null,
            "lastMessageCount": null, "createdAt": "t", "lastActivityAt": "t",
            "archivedAt": null, "manager": manager
        }))
        .unwrap()
    };
    let rows = [row("m", true), row("o", false)];

    assert!(ToolAccess::for_session(&rows, "m").manager);
    assert!(!ToolAccess::for_session(&rows, "o").manager);
    assert!(!ToolAccess::for_session(&rows, "missing").manager);
}

#[test]
fn child_sessions_get_no_tools() {
    let access = ToolAccess {
        role: Role::Child,
        depth: 2,
        manager: false,
        auto_handoff: true,
    };
    assert!(tools_for(access).is_empty());
    assert!(host_tool_defs(access).is_empty());
}

#[test]
fn child_role_gets_no_checklist_tool() {
    let access = ToolAccess {
        role: Role::Child,
        depth: 2,
        manager: false,
        auto_handoff: true,
    };
    assert!(!tools_for(access).contains(&"refract_checklist"));
    assert!(host_tool_defs(access)
        .iter()
        .all(|d| d["name"] != "refract_checklist"));
    assert!(!overlay::render(access).contains("refract_checklist"));
}

#[test]
fn the_checklist_tool_is_a_session_host_tool_and_the_overlay_registers_nothing_else() {
    // `refract_checklist` reaches omp only as an entry of the Session's `set_host_tools` list. The
    // overlay may pre-approve it, but must carry no tool, subagent or agent registration of its own.
    for access in [ToolAccess::for_depth(1), ToolAccess::for_depth(2)] {
        let defs = host_tool_defs(access);
        let registered = defs.iter().filter(|d| d["name"] == "refract_checklist");
        assert_eq!(registered.count(), 1, "{access:?}");

        let overlay: serde_norway::Value =
            serde_norway::from_str(&overlay::render(access)).unwrap();
        let top: Vec<&str> = overlay
            .as_mapping()
            .unwrap()
            .keys()
            .filter_map(|k| k.as_str())
            .collect();
        assert_eq!(top, ["ask", "collab", "tools"], "{access:?}");
        let tools: Vec<&str> = overlay["tools"]
            .as_mapping()
            .unwrap()
            .keys()
            .filter_map(|k| k.as_str())
            .collect();
        assert_eq!(tools, ["intentTracing", "approval"], "{access:?}");
    }
}

#[test]
fn router_plans_the_checklist_tool_as_native() {
    let plan = router::plan("refract_checklist", &json!({ "action": "get" })).unwrap();
    assert!(matches!(plan, router::Plan::Native { .. }));
}

#[test]
fn router_plans_the_staff_names_tool_as_native_and_refuses_a_bad_count() {
    let plan = router::plan("refract_staff_names", &json!({ "count": 2 })).unwrap();
    assert!(matches!(plan, router::Plan::Native { .. }));
    for count in [0, 9] {
        let err = router::plan("refract_staff_names", &json!({ "count": count })).unwrap_err();
        assert_eq!(err.code, router::INVALID_INPUT);
    }
}

#[test]
fn child_sessions_are_never_offered_the_session_tools() {
    let access = ToolAccess {
        role: Role::Child,
        depth: 2,
        manager: false,
        auto_handoff: true,
    };
    let offered = tools_for(access);
    for tool in sessions::SESSION_TOOLS {
        assert!(!offered.contains(&tool), "{tool}");
    }
    assert!(host_tool_defs(access).is_empty());
}

#[test]
fn definitions_match_the_rpc_host_tool_shape() {
    for def in host_tool_defs(ToolAccess::for_depth(1)) {
        assert_eq!(def["loadMode"], "essential");
        assert!(def["name"].is_string());
        assert!(!def["description"].as_str().unwrap().is_empty());
        assert_eq!(def["parameters"]["type"], "object");
    }
}

#[test]
fn refusal_sets_tool_unavailable() {
    let dir = tempfile::tempdir().unwrap();
    let store = ChecklistStore::new(dir.path().to_path_buf());

    note_registration(&store, "s1", false);

    assert!(store.tool_unavailable("s1"));
    assert!(!store.tool_unavailable("s2"));
}

#[test]
fn accepted_registration_clears_tool_unavailable() {
    let dir = tempfile::tempdir().unwrap();
    let store = ChecklistStore::new(dir.path().to_path_buf());
    store.set_tool_unavailable("s1");

    note_registration(&store, "s1", true);

    assert!(!store.tool_unavailable("s1"));
}
