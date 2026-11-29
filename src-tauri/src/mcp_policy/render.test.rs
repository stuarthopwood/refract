use super::*;
use crate::mcp_policy::model::ServerPolicy;

fn user() -> UserServers {
    let mut user = UserServers::default();
    user.servers.insert(
        "a".into(),
        json!({"command": "run-a", "env": {"KEY": "v"}, "args": ["x"]}),
    );
    user.servers.insert("b".into(), json!({"url": "https://b"}));
    user
}

fn policy(entries: &[(&str, Option<bool>, Option<bool>)]) -> McpPolicy {
    McpPolicy {
        servers: entries
            .iter()
            .map(|(n, e, i)| {
                (
                    n.to_string(),
                    ServerPolicy {
                        enabled: *e,
                        instructions: *i,
                    },
                )
            })
            .collect(),
    }
}

#[test]
fn enabled_off_gives_the_toggle_and_a_placeholder_command() {
    let out = render(&policy(&[("a", Some(false), None)]), &user()).unwrap();
    assert_eq!(
        out,
        json!({"mcpServers": {"a": {"enabled": false, "command": PLACEHOLDER_COMMAND}}})
    );
}

#[test]
fn instructions_off_copies_the_entry_verbatim_and_adds_the_flag() {
    let out = render(&policy(&[("a", None, Some(false))]), &user()).unwrap();
    assert_eq!(
        out["mcpServers"]["a"],
        json!({"command": "run-a", "env": {"KEY": "v"}, "args": ["x"], "instructions": false})
    );
}

#[test]
fn enabled_off_wins_over_instructions_off() {
    let out = render(&policy(&[("a", Some(false), Some(false))]), &user()).unwrap();
    assert_eq!(out["mcpServers"]["a"]["enabled"], json!(false));
    assert!(out["mcpServers"]["a"].get("env").is_none());
}

#[test]
fn a_server_left_at_the_default_is_absent() {
    let out = render(
        &policy(&[("a", None, Some(false)), ("b", Some(true), Some(true))]),
        &user(),
    )
    .unwrap();
    assert!(out["mcpServers"].get("b").is_none());
}

#[test]
fn a_tool_list_only_server_gets_only_the_enabled_toggle() {
    let off = render(&policy(&[("seen", Some(false), None)]), &user()).unwrap();
    assert_eq!(off["mcpServers"]["seen"]["enabled"], json!(false));
    assert!(render(&policy(&[("seen", None, Some(false))]), &user()).is_none());
}

#[test]
fn an_all_default_policy_renders_no_file() {
    assert!(render(&McpPolicy::default(), &user()).is_none());
    assert!(render(&policy(&[("a", None, None)]), &user()).is_none());
}

#[test]
fn the_list_keys_are_never_written() {
    let mut user = user();
    user.allowlist.insert("a".into());
    let out = render(
        &policy(&[("a", Some(false), None), ("b", None, Some(false))]),
        &user,
    )
    .unwrap();
    let text = out.to_string();
    assert!(!text.contains("disabledServers") && !text.contains("enabledServers"));
    assert_eq!(out.as_object().unwrap().len(), 1);
}

#[test]
fn an_allowlist_drops_only_the_servers_it_names() {
    let mut user = user();
    user.allowlist.insert("a".into());
    let out = render(
        &policy(&[("a", Some(false), None), ("b", Some(false), None)]),
        &user,
    )
    .unwrap();
    assert!(out["mcpServers"].get("a").is_none());
    assert_eq!(out["mcpServers"]["b"]["enabled"], json!(false));
    user.allowlist.insert("b".into());
    assert!(render(
        &policy(&[("a", Some(false), None), ("b", Some(false), None)]),
        &user
    )
    .is_none());
}

#[test]
fn project_config_off_drops_every_server() {
    let mut user = user();
    user.project_config_enabled = false;
    assert!(render(&policy(&[("a", Some(false), None)]), &user).is_none());
}
