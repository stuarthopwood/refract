use serde_json::{json, Value};

use super::*;
use crate::mcp_policy::model::ServerPolicy;
use crate::mcp_policy::render::{ALLOWLIST_REASON, PROJECT_CONFIG_OFF_REASON};

fn user(names: &[&str]) -> UserServers {
    UserServers {
        servers: names
            .iter()
            .map(|n| {
                (
                    n.to_string(),
                    json!({ "command": "secret-cmd", "env": { "K": "secret-env" } }),
                )
            })
            .collect(),
        project_config_enabled: true,
        ..Default::default()
    }
}

fn counts(tools: &[&str]) -> ToolCounts {
    let counts = ToolCounts::default();
    counts.record_from_state(&json!({ "dumpTools": tools }));
    counts
}

#[test]
fn rows_merge_native_files_tool_list_and_policy_names_sorted() {
    let policy = McpPolicy {
        servers: [(
            "zed".to_string(),
            ServerPolicy {
                enabled: Some(false),
                instructions: None,
            },
        )]
        .into(),
    };
    let rows = build(
        &policy,
        &user(&["b"]),
        &counts(&["mcp__a__x", "mcp__a__y", "mcp__b__x"]),
    );
    let names: Vec<_> = rows.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["a", "b", "zed"]);
    assert_eq!(
        (rows[0].from_native_files, rows[0].tool_count),
        (false, Some(2))
    );
    assert_eq!(
        (rows[1].from_native_files, rows[1].tool_count),
        (true, Some(1))
    );
    assert!(!rows[2].enabled && rows[2].instructions);
}

#[test]
fn the_tool_count_is_unknown_before_any_session() {
    let rows = build(&McpPolicy::default(), &user(&["a"]), &ToolCounts::default());
    assert_eq!(rows[0].tool_count, None);
    assert!(rows[0].enabled && rows[0].instructions);
}

#[test]
fn an_allowlist_blocks_only_the_servers_it_names() {
    let mut blocked = user(&["a", "b"]);
    blocked.allowlist.insert("a".into());
    let rows = build(&McpPolicy::default(), &blocked, &counts(&["mcp__only__t"]));
    assert_eq!(rows[0].unavailable_reason, Some(ALLOWLIST_REASON));
    assert_eq!(rows[1].unavailable_reason, None, "b is not named");
    assert_eq!(rows[2].unavailable_reason, None, "seen only in a tool list");
}

#[test]
fn project_config_off_names_its_reason_on_every_native_row() {
    let mut off = user(&["a"]);
    off.project_config_enabled = false;
    let rows = build(&McpPolicy::default(), &off, &ToolCounts::default());
    assert_eq!(rows[0].unavailable_reason, Some(PROJECT_CONFIG_OFF_REASON));
}

#[test]
fn a_serialised_row_holds_no_command_env_header_or_token() {
    let rows = build(&McpPolicy::default(), &user(&["a"]), &ToolCounts::default());
    let text = serde_json::to_string(&rows).unwrap();
    assert!(!text.contains("secret-cmd") && !text.contains("secret-env"));
    let value: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value[0]["fromNativeFiles"], json!(true));
}
