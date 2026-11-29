use super::*;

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
fn project_entry_beats_global_for_that_server_only() {
    let global = policy(&[("a", Some(false), None), ("b", None, Some(false))]);
    let project = policy(&[("a", Some(true), None)]);
    let merged = effective(&global, Some(&project));
    assert!(merged.for_server("a").is_enabled());
    assert!(!merged.for_server("b").sends_instructions());
}

#[test]
fn project_entry_replaces_the_global_entry_whole() {
    let global = policy(&[("a", None, Some(false))]);
    let project = policy(&[("a", Some(false), None)]);
    let merged = effective(&global, Some(&project));
    assert!(!merged.for_server("a").is_enabled());
    assert!(merged.for_server("a").sends_instructions());
}

#[test]
fn a_missing_entry_is_on_and_on() {
    let merged = effective(&McpPolicy::default(), None);
    let server = merged.for_server("anything");
    assert!(server.is_enabled() && server.sends_instructions());
}

#[test]
fn an_empty_or_all_default_policy_changes_nothing() {
    assert!(effective(&McpPolicy::default(), None).changes_nothing());
    assert!(policy(&[("a", Some(true), Some(true)), ("b", None, None)]).changes_nothing());
    assert!(!policy(&[("a", None, Some(false))]).changes_nothing());
}

#[test]
fn an_older_shape_round_trips_through_json() {
    let parsed: McpPolicy = serde_json::from_str(r#"{"a":{"enabled":false}}"#).unwrap();
    assert!(!parsed.for_server("a").is_enabled());
    assert_eq!(
        serde_json::to_string(&parsed).unwrap(),
        r#"{"a":{"enabled":false}}"#
    );
}
