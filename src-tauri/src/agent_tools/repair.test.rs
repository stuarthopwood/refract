use serde_json::{json, Value};

use super::*;

fn fixed(schema: &Value, args: Value) -> Value {
    repair(schema, &args).expect("a repair").0
}

fn untouched(schema: &Value, args: Value) {
    assert!(repair(schema, &args).is_none(), "{args}");
}

fn object_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "input": { "type": "object", "properties": { "n": { "type": "integer" } } },
            "list": { "type": "array" }
        }
    })
}

#[test]
fn a_json_string_becomes_the_declared_object_or_array() {
    let (value, fixes) = repair(
        &object_schema(),
        &json!({ "input": "{\"n\": 5}", "list": "[1,2]" }),
    )
    .unwrap();
    assert_eq!(value, json!({ "input": { "n": 5 }, "list": [1, 2] }));
    assert_eq!(fixes.len(), 2);
    assert!(fixes.iter().all(|f| f.rule == Rule::JsonString));
}

#[test]
fn a_json_string_of_the_wrong_type_or_invalid_json_is_left_alone() {
    untouched(&object_schema(), json!({ "input": "[1]" }));
    untouched(&object_schema(), json!({ "list": "{\"a\":1}" }));
    untouched(&object_schema(), json!({ "input": "{not json" }));
    untouched(&object_schema(), json!({ "input": "5" }));
}

#[test]
fn an_oversize_json_string_is_left_alone() {
    let big = format!("[{}0]", "0,".repeat(MAX_JSON_STRING_BYTES));
    untouched(&object_schema(), json!({ "list": big }));
}

#[test]
fn a_parsed_string_is_walked_for_further_slips() {
    let (value, fixes) = repair(&object_schema(), &json!({ "input": "{\"n\": \"7\"}" })).unwrap();
    assert_eq!(value, json!({ "input": { "n": 7 } }));
    let paths: Vec<_> = fixes.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths, ["arguments.input", "arguments.input.n"]);
}

#[test]
fn boolean_strings_become_booleans() {
    let schema = json!({ "type": "object", "properties": { "a": { "type": "boolean" } } });
    assert_eq!(fixed(&schema, json!({ "a": "true" })), json!({ "a": true }));
    assert_eq!(
        fixed(&schema, json!({ "a": "false" })),
        json!({ "a": false })
    );
    untouched(&schema, json!({ "a": "True" }));
    untouched(&schema, json!({ "a": "yes" }));
}

#[test]
fn canonical_decimal_strings_become_numbers() {
    let schema = json!({
        "type": "object",
        "properties": { "i": { "type": "integer" }, "f": { "type": "number" } }
    });
    let value = fixed(&schema, json!({ "i": "12", "f": "-2.5" }));
    assert_eq!(value, json!({ "i": 12, "f": -2.5 }));
    assert_eq!(fixed(&schema, json!({ "f": "3" })), json!({ "f": 3 }));
    assert_eq!(fixed(&schema, json!({ "i": "0" })), json!({ "i": 0 }));
}

#[test]
fn non_canonical_numeric_strings_are_left_alone() {
    let schema = json!({
        "type": "object",
        "properties": { "i": { "type": "integer" }, "f": { "type": "number" } }
    });
    for text in ["007", "+5", " 5", "5 ", "1e3", "0x10", "-0", "", "-", "1.5"] {
        untouched(&schema, json!({ "i": text }));
    }
    for text in ["1e3", "1.", ".5", "01.5", "1.5e2", "1,5", "-0.0", "-0.00"] {
        untouched(&schema, json!({ "f": text }));
    }
}

#[test]
fn a_single_enum_member_matches_by_case_whitespace_and_dash_or_underscore() {
    let schema = json!({
        "type": "object",
        "properties": { "p": { "type": "string", "enum": ["git-changes", "file_explorer"] } }
    });
    for text in ["Git-Changes", " git-changes ", "git_changes", "GIT_CHANGES"] {
        assert_eq!(
            fixed(&schema, json!({ "p": text })),
            json!({ "p": "git-changes" }),
            "{text}"
        );
    }
    assert_eq!(
        fixed(&schema, json!({ "p": "file-explorer" })),
        json!({ "p": "file_explorer" })
    );
}

#[test]
fn an_exact_enum_member_a_stranger_and_a_fuzzy_value_are_left_alone() {
    let schema = json!({
        "type": "object",
        "properties": { "p": { "type": "string", "enum": ["git-changes", "outline"] } }
    });
    untouched(&schema, json!({ "p": "git-changes" }));
    untouched(&schema, json!({ "p": "git changes" }));
    untouched(&schema, json!({ "p": "outlines" }));
    untouched(&schema, json!({ "p": "" }));
}

#[test]
fn two_near_enum_members_are_ambiguous() {
    let schema = json!({
        "type": "object",
        "properties": { "p": { "type": "string", "enum": ["foo_bar", "foo-bar"] } }
    });
    untouched(&schema, json!({ "p": "FOO_BAR" }));
}

#[test]
fn free_text_unknown_keys_and_missing_fields_are_never_touched() {
    let schema = json!({
        "type": "object",
        "properties": { "text": { "type": "string" } },
        "required": ["text"],
        "additionalProperties": false
    });
    untouched(&schema, json!({ "text": "true" }));
    untouched(&schema, json!({ "text": "{\"a\":1}" }));
    untouched(&schema, json!({ "bogus": "5" }));
    untouched(&schema, json!({}));
}

#[test]
fn array_items_are_repaired_with_an_indexed_path() {
    let schema = json!({
        "type": "object",
        "properties": { "qs": { "type": "array", "items": {
            "type": "object", "properties": { "multi": { "type": "boolean" } } } } }
    });
    let (value, fixes) = repair(&schema, &json!({ "qs": [{ "multi": "true" }] })).unwrap();
    assert_eq!(value, json!({ "qs": [{ "multi": true }] }));
    assert_eq!(fixes[0].path, "arguments.qs[0].multi");
}

#[test]
fn eight_fixes_repair_and_nine_return_nothing() {
    let schema = json!({
        "type": "object",
        "properties": { "n": { "type": "array", "items": { "type": "integer" } } }
    });
    let eight: Vec<_> = (0..8).map(|i| json!(i.to_string())).collect();
    let (_, fixes) = repair(&schema, &json!({ "n": eight })).unwrap();
    assert_eq!(fixes.len(), 8);
    let nine: Vec<_> = (0..9).map(|i| json!(i.to_string())).collect();
    untouched(&schema, json!({ "n": nine }));
}

#[test]
fn the_walk_is_depth_bounded() {
    let mut schema = json!({ "type": "boolean" });
    let mut args = json!("true");
    for _ in 0..(MAX_DEPTH + 2) {
        schema = json!({ "type": "object", "properties": { "a": schema } });
        args = json!({ "a": args });
    }
    untouched(&schema, args);
}

#[test]
fn a_clean_call_has_no_repair() {
    untouched(&object_schema(), json!({ "input": { "n": 5 } }));
}

#[test]
fn the_log_text_holds_sizes_and_truncated_scalars_only() {
    let secret = "x".repeat(500);
    let schema = json!({ "type": "object", "properties": { "p": { "type": "object" } } });
    let (_, fixes) = repair(&schema, &json!({ "p": format!("{{\"k\":\"{secret}\"}}") })).unwrap();
    assert!(fixes[0].before.starts_with("string of "));
    assert!(!fixes[0].before.contains('x'));
    assert_eq!(fixes[0].after, "object");
    let long = format!("  {}-x  ", "A".repeat(100));
    let enum_schema = json!({
        "type": "object",
        "properties": { "p": { "enum": [format!("{}_x", "a".repeat(100))] } }
    });
    let (_, fixes) = repair(&enum_schema, &json!({ "p": long })).unwrap();
    assert!(fixes[0].before.chars().count() <= 61);
    assert!(fixes[0].after.chars().count() <= 61);
}

#[test]
fn the_notice_has_one_prefixed_line_per_fix() {
    let schema = json!({
        "type": "object",
        "properties": { "a": { "type": "boolean" }, "b": { "type": "integer" } }
    });
    let (_, fixes) = repair(&schema, &json!({ "a": "true", "b": "2" })).unwrap();
    let text = notice(&fixes).unwrap();
    let lines: Vec<_> = text.lines().collect();
    assert_eq!(lines.len(), 2);
    assert!(lines.iter().all(|l| l.starts_with(REPAIR_NOTICE_PREFIX)));
    assert!(text.contains("arguments.a: boolean-string"));
    assert_eq!(notice(&[]), None);
}

#[test]
fn the_notice_part_is_added_to_a_success_frame_only() {
    let ok = json!({ "result": { "content": [{ "type": "text", "text": "{}" }] } });
    let with = with_repair_notice(ok.clone(), Some("refract-repaired: a: b"));
    assert_eq!(with["result"]["content"].as_array().unwrap().len(), 2);
    assert_eq!(
        with["result"]["content"][1]["text"],
        "refract-repaired: a: b"
    );
    assert_eq!(with_repair_notice(ok.clone(), None), ok);
    let err =
        json!({ "isError": true, "result": { "content": [{ "type": "text", "text": "e" }] } });
    assert_eq!(
        with_repair_notice(err.clone(), Some("refract-repaired: a: b")),
        err
    );
}

#[test]
fn the_log_line_escapes_control_characters_in_the_model_text() {
    let fix = Repair {
        path: "arguments.p".to_string(),
        rule: Rule::EnumMember,
        before: "a\nagent tools: forged\r\u{1b}[0m".to_string(),
        after: "\"a\"".to_string(),
    };
    let line = log_line("refract_open_panel", &fix);
    assert!(!line.contains(['\n', '\r', '\u{1b}']), "{line:?}");
    assert!(line.contains("a\\nagent tools: forged\\r\\u{1b}[0m"));
    assert!(line.starts_with("agent tools: repaired refract_open_panel arguments.p (enum-member)"));
}
