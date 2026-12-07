// Tests for `store/mcp_policy.rs`: the global default round-trips through settings.json.
use serde_json::json;

use super::*;

async fn scratch_dir() -> std::path::PathBuf {
    let dir = crate::test_scratch::path(format!("refract-mcp-store-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    dir
}

fn policy(entries: &[(&str, Option<bool>, Option<bool>)]) -> McpPolicy {
    McpPolicy {
        servers: entries
            .iter()
            .map(|(name, enabled, instructions)| {
                (
                    name.to_string(),
                    ServerPolicy {
                        enabled: *enabled,
                        instructions: *instructions,
                    },
                )
            })
            .collect(),
    }
}

#[test]
fn parse_reads_no_policy_when_the_key_is_absent_or_not_an_object() {
    assert!(parse(&Map::new()).servers.is_empty());
    for bad in [json!(null), json!([]), json!("on"), json!(3)] {
        let object = json!({ KEY: bad });
        assert!(parse(object.as_object().unwrap()).servers.is_empty());
    }
}

#[test]
fn parse_skips_a_malformed_entry_and_keeps_the_rest() {
    let object =
        json!({ KEY: { "a": { "enabled": false }, "b": "off", "c": { "instructions": 1 } } });
    let parsed = parse(object.as_object().unwrap());
    assert_eq!(parsed, policy(&[("a", Some(false), None)]));
}

#[tokio::test]
async fn an_older_file_loads_as_no_policy() {
    let dir = scratch_dir().await;
    tokio::fs::write(dir.join("settings.json"), r#"{"version":1}"#)
        .await
        .unwrap();
    let store = SettingsStore::open(&dir).await.unwrap();
    assert!(store.get().mcp_policy.servers.is_empty());
}

#[tokio::test]
async fn a_saved_policy_round_trips_and_never_lands_in_the_unrecognised_keys() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    let saved = policy(&[("github", Some(false), None), ("db", None, Some(false))]);
    store.set_mcp_policy(saved.clone()).await.unwrap();

    let reopened = SettingsStore::open(&dir).await.unwrap();
    assert_eq!(reopened.get().mcp_policy, saved);
    assert!(!reopened.get().extra.contains_key(KEY));
    let wire = serde_json::to_value(reopened.get()).unwrap();
    assert_eq!(wire[KEY]["github"], json!({ "enabled": false }));
}

#[tokio::test]
async fn an_empty_policy_writes_no_key() {
    let dir = scratch_dir().await;
    let mut store = SettingsStore::open(&dir).await.unwrap();
    store
        .set_mcp_policy(policy(&[("a", Some(false), None)]))
        .await
        .unwrap();
    store.set_mcp_policy(McpPolicy::default()).await.unwrap();
    let text = tokio::fs::read_to_string(dir.join("settings.json"))
        .await
        .unwrap();
    assert!(!text.contains(KEY));
}

#[test]
fn a_global_switch_back_to_on_drops_the_entry() {
    let off = with_switch(
        &McpPolicy::default(),
        &McpPolicy::default(),
        "a",
        Switch::Enabled,
        false,
        false,
    );
    assert_eq!(off, policy(&[("a", Some(false), None)]));
    let on = with_switch(&off, &off, "a", Switch::Enabled, true, false);
    assert!(on.servers.is_empty());
}

#[test]
fn a_project_switch_keeps_the_global_value_of_the_other_switch_and_its_own_default_entry() {
    let global = policy(&[("a", Some(false), None)]);
    let project = with_switch(
        &McpPolicy::default(),
        &global,
        "a",
        Switch::Instructions,
        false,
        true,
    );
    assert_eq!(project, policy(&[("a", Some(false), Some(false))]));
    let back = with_switch(&project, &global, "a", Switch::Enabled, true, true);
    assert_eq!(back, policy(&[("a", Some(true), Some(false))]));
}

#[test]
fn switch_from_wire_accepts_only_the_two_switches() {
    assert_eq!(Switch::from_wire("enabled"), Some(Switch::Enabled));
    assert_eq!(
        Switch::from_wire("instructions"),
        Some(Switch::Instructions)
    );
    assert_eq!(Switch::from_wire("tools"), None);
}
