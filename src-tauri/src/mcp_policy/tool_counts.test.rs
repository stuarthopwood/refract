use serde_json::json;

use super::*;

#[test]
fn counts_tools_per_server_and_ignores_built_in_tools() {
    let counts = ToolCounts::default();
    counts.record_from_state(&json!({ "dumpTools": [
        "bash", "mcp__alpha__one", "mcp__alpha__two", { "name": "mcp__beta__one" }, { "name": "read" }
    ]}));
    assert_eq!(counts.count("alpha"), Some(2));
    assert_eq!(counts.count("beta"), Some(1));
    assert_eq!(
        counts.servers(),
        vec!["alpha".to_string(), "beta".to_string()]
    );
}

#[test]
fn the_count_is_unknown_before_any_session_has_run() {
    let counts = ToolCounts::default();
    assert_eq!(counts.count("alpha"), None);
    assert!(counts.servers().is_empty());
}

#[test]
fn a_server_missing_from_a_recorded_list_counts_zero() {
    let counts = ToolCounts::default();
    counts.record_from_state(&json!({ "dumpTools": ["bash"] }));
    assert_eq!(counts.count("alpha"), Some(0));
}

#[test]
fn a_state_without_a_tool_list_keeps_the_last_counts() {
    let counts = ToolCounts::default();
    counts.record_from_state(&json!({ "dumpTools": ["mcp__alpha__one"] }));
    counts.record_from_state(&json!({ "messageCount": 4 }));
    assert_eq!(counts.count("alpha"), Some(1));
}

#[test]
fn a_tool_list_only_server_is_listed() {
    let counts = ToolCounts::default();
    counts.record_from_state(&json!({ "dumpTools": ["mcp__seen_only__ping"] }));
    assert_eq!(counts.servers(), vec!["seen_only".to_string()]);
}
