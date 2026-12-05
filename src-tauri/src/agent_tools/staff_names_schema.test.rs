use serde_json::json;

use super::*;

fn code(args: Value) -> String {
    parse(&args).expect_err("expected invalid input").code
}

#[test]
fn a_count_outside_one_to_eight_or_not_an_integer_is_invalid_input() {
    for bad in [
        json!({ "count": 0 }),
        json!({ "count": 9 }),
        json!({ "count": -1 }),
        json!({ "count": 1.5 }),
        json!({ "count": "3" }),
        json!({ "count": null }),
        json!({}),
        json!([]),
    ] {
        assert_eq!(code(bad.clone()), INVALID_INPUT, "{bad}");
    }
}

#[test]
fn a_bad_for_is_invalid_input() {
    for bad in [
        json!({ "count": 2, "for": "reviewer" }),
        json!({ "count": 2, "for": [{}, {}, {}] }),
        json!({ "count": 2, "for": ["reviewer"] }),
        json!({ "count": 2, "for": [{ "agent": 3 }] }),
        json!({ "count": 2, "for": [{ "task": ["x"] }] }),
        json!({ "count": 2, "for": [{ "role": "x" }] }),
        json!({ "count": 2, "other": true }),
    ] {
        assert_eq!(code(bad.clone()), INVALID_INPUT, "{bad}");
    }
}

#[test]
fn the_edges_of_the_range_and_a_short_for_are_accepted() {
    assert_eq!(parse(&json!({ "count": 1 })).unwrap(), (1, vec![]));
    assert_eq!(parse(&json!({ "count": 8 })).unwrap().0, 8);
    let (count, specs) = parse(&json!({
        "count": 3,
        "for": [{ "agent": "reviewer", "task": "check the diff" }, {}]
    }))
    .unwrap();
    assert_eq!(count, 3);
    assert_eq!(
        specs,
        vec![
            Spec {
                agent: Some("reviewer".into()),
                task: Some("check the diff".into())
            },
            Spec::default()
        ]
    );
}

#[test]
fn a_for_text_is_capped_in_the_schema_and_in_the_input_check() {
    let schema = parameters();
    for key in ["agent", "task"] {
        assert_eq!(
            schema["properties"]["for"]["items"]["properties"][key]["maxLength"],
            MAX_TEXT
        );
        let at_cap = "x".repeat(MAX_TEXT);
        let over = "x".repeat(MAX_TEXT + 1);
        assert!(parse(&json!({ "count": 1, "for": [{ key: at_cap }] })).is_ok());
        assert_eq!(
            code(json!({ "count": 1, "for": [{ key: over }] })),
            INVALID_INPUT
        );
    }
}

#[test]
fn the_schema_and_the_input_check_agree_on_the_range() {
    let schema = parameters();
    assert_eq!(schema["properties"]["count"]["minimum"], 1);
    assert_eq!(schema["properties"]["count"]["maximum"], MAX_COUNT);
    assert_eq!(schema["required"], json!(["count"]));
}
