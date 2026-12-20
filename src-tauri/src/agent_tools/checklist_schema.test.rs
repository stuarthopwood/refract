use super::*;

#[test]
fn description_requires_seen_rev_and_get_before_edit() {
    let text = description();
    assert!(text.contains("seenRev"));
    assert!(text.contains("call `get` before you edit"));
}

#[test]
fn description_says_a_plain_get_marks_developer_changes_seen() {
    let text = description();
    assert!(
        text.contains("`get` without `baseRev` also marks the developer changes it lists as seen")
    );
    assert!(text.contains("on `update` and on a `get` that must not mark them seen"));
    let base_rev = parameters()["properties"]["baseRev"]["description"].to_string();
    assert!(base_rev.contains("omit it to mark the listed developer changes as seen"));
}

#[test]
fn description_says_the_checklist_is_the_plan() {
    let text = description();
    assert!(text.contains("This checklist is your plan for the work"));
    assert!(text.contains("does not replace the working mode's plan"));
    assert!(!text.contains("scratch"));
    assert!(!text.contains("OMP todo"));
    assert!(text.contains("`owner` to `human`"));
}

fn collect_property_keys(node: &Value, out: &mut Vec<String>) {
    match node {
        Value::Object(map) => {
            if let Some(Value::Object(props)) = map.get("properties") {
                out.extend(props.keys().cloned());
            }
            map.values().for_each(|v| collect_property_keys(v, out));
        }
        Value::Array(items) => items.iter().for_each(|v| collect_property_keys(v, out)),
        _ => {}
    }
}

#[test]
fn parameters_have_no_session_or_checklist_id() {
    let schema = parameters();
    let mut keys = Vec::new();
    collect_property_keys(&schema, &mut keys);
    assert!(keys.iter().any(|k| k == "requiresValue"));
    for key in keys {
        let lower = key.to_lowercase();
        assert!(
            !lower.contains("session") && !lower.contains("checklistid"),
            "{key}"
        );
    }
    assert_eq!(schema["additionalProperties"], json!(false));
}

#[test]
fn parameters_cap_ops_at_20() {
    assert_eq!(parameters()["properties"]["ops"]["maxItems"], json!(20));
    assert_eq!(
        parameters()["properties"]["ops"]["maxItems"],
        json!(crate::checklist::model::MAX_OPS)
    );
}

#[test]
fn parameters_expose_owner_enum_on_create_items_and_add() {
    let schema = parameters();
    let expected = json!(["agent", "human", "either"]);
    let create_item = &schema["properties"]["items"]["items"]["properties"]["owner"];
    let add_item =
        &schema["properties"]["ops"]["items"]["properties"]["item"]["properties"]["owner"];
    assert_eq!(create_item["enum"], expected);
    assert_eq!(add_item["enum"], expected);
}

#[test]
fn status_enum_matches_item_status_all() {
    let schema = parameters();
    let listed = &schema["properties"]["ops"]["items"]["properties"]["status"]["enum"];
    assert_eq!(listed, &json!(crate::checklist::model::ItemStatus::ALL));
}

#[test]
fn agent_completable_description_names_the_complete_this_step_send() {
    let schema = parameters();
    let item = &schema["properties"]["items"]["items"]["properties"]["agentCompletable"];
    let text = item["description"].as_str().unwrap();
    assert!(text.contains("complete this step"));
    assert!(!text.contains("Whether you may"));
}

#[test]
fn description_carries_keep_current_guidance_under_the_cap() {
    let text = description();
    for phrase in [
        "same turn as the work",
        "before you start a step, set it `in_progress` in its own update",
        "set it `complete` once its work is verified",
        "never jump from `upcoming` straight to `complete`",
        "`blocked` when it stalls",
        "make the checklist match what is done",
        "yours to update, from the subagent's result",
    ] {
        assert!(text.contains(phrase), "missing: {phrase}");
    }
    assert!(text.len() <= 2000, "description is {} bytes", text.len());
}

#[test]
fn description_says_refract_works_out_next_and_next_only_overrides() {
    assert!(description()
        .contains("Refract works out the Next step itself: set `next` only to override it"));
}

#[test]
fn depends_on_is_capped_on_create_items_add_item_and_edit() {
    let schema = parameters();
    let op = &schema["properties"]["ops"]["items"]["properties"];
    let cap = json!(crate::checklist::model::MAX_DEPENDS_ON);
    for node in [
        &schema["properties"]["items"]["items"]["properties"]["dependsOn"],
        &op["item"]["properties"]["dependsOn"],
        &op["dependsOn"],
    ] {
        assert_eq!(node["type"], json!("array"));
        assert_eq!(node["maxItems"], cap);
    }
}

#[test]
fn time_box_and_alarm_are_offered_on_create_items_add_item_and_edit() {
    let schema = parameters();
    let op = &schema["properties"]["ops"]["items"]["properties"];
    for node in [
        &schema["properties"]["items"]["items"]["properties"],
        &op["item"]["properties"],
        op,
    ] {
        assert_eq!(
            node["timeBox"]["properties"]["kind"]["enum"],
            json!(["duration", "due", "window", "none"])
        );
        assert_eq!(node["alarm"]["properties"]["on"]["type"], json!("boolean"));
    }
}

#[test]
fn description_says_the_bell_is_off_by_default_and_a_duration_starts_at_in_progress() {
    let text = description();
    assert!(text.contains("duration that starts at `in_progress`"));
    assert!(text.contains("the bell is off by default for steps you time"));
}
