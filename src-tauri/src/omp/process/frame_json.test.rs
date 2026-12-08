// Each drop test runs on a 2 MiB stack, where a recursive drop of a deep frame overflows.

use super::*;

const MESSAGES: usize = 5_000;

/// `get_tree`'s shape: `messages` entries in a straight line, two JSON levels each.
fn linear_tree(messages: usize) -> String {
    let open = r#"{"entry":{"type":"message","id":"m","message":{"role":"user","content":"hi"}},"children":["#;
    format!(
        r#"{{"leafId":"m","tree":[{}{}]}}"#,
        open.repeat(messages),
        "]}".repeat(messages)
    )
}

fn on_small_stack(body: impl FnOnce() + Send + 'static) {
    std::thread::Builder::new()
        .stack_size(2 * 1024 * 1024)
        .spawn(body)
        .unwrap()
        .join()
        .expect("the 2 MiB stack thread survived");
}

#[test]
fn a_5000_message_tree_parses_and_nests_past_ten_thousand_levels() {
    on_small_stack(|| {
        let frame = parse_frame(&linear_tree(MESSAGES)).expect("parses");
        assert!(frame.depth() > 10_000);
        assert_eq!(frame["leafId"], "m");
    });
}

#[test]
fn a_200_level_frame_parses() {
    let frame = parse_frame(&format!("{}{}", "[".repeat(200), "]".repeat(200))).unwrap();
    assert_eq!(frame.depth(), 200);
}

#[test]
fn plain_serde_json_still_hits_the_limit_this_parser_lifts() {
    let text = linear_tree(MESSAGES);
    let err = serde_json::from_str::<Value>(&text).unwrap_err();
    assert!(
        err.to_string().contains("recursion limit exceeded"),
        "{err}"
    );
}

#[test]
fn invalid_and_truncated_json_are_errors() {
    assert!(parse_frame("{not json").is_err());
    assert!(parse_frame(&linear_tree(300)[..500]).is_err());
    assert!(parse_frame(r#"{"type":"x"} trailing"#).is_err());
}

#[test]
fn a_5000_message_tree_drops_without_overflowing_the_stack() {
    on_small_stack(|| drop(parse_frame(&linear_tree(MESSAGES)).unwrap()));
}

#[test]
fn a_100000_level_array_drops_without_overflowing_the_stack() {
    on_small_stack(|| {
        let text = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
        drop(parse_frame(&text).unwrap());
    });
}

#[test]
fn a_mixed_array_and_object_chain_drops_without_overflowing_the_stack() {
    on_small_stack(|| {
        let text = format!(
            "{}1{}",
            r#"{"a":[{"b":["#.repeat(20_000),
            "]}]}".repeat(20_000)
        );
        drop(parse_frame(&text).unwrap());
    });
}

#[test]
fn a_shallow_frame_drops_and_keeps_its_content_until_then() {
    let frame = parse_frame(r#"{"a":[1,{"b":"c"}]}"#).unwrap();
    assert_eq!(frame["a"][1]["b"], "c");
    assert_eq!(frame.into_inner()["a"][0], 1);
}

#[test]
fn only_a_frame_nested_past_the_limit_exceeds_it() {
    let at_limit = parse_frame(&format!("{}{}", "[".repeat(128), "]".repeat(128))).unwrap();
    let past = parse_frame(&format!("{}{}", "[".repeat(129), "]".repeat(129))).unwrap();
    assert!(at_limit.depth() <= MAX_EVENT_DEPTH);
    assert!(past.depth() > MAX_EVENT_DEPTH);
}

#[test]
fn a_deep_tree_missing_its_final_brace_errors_without_overflowing_the_stack() {
    on_small_stack(|| {
        let text = linear_tree(MESSAGES);
        assert!(parse_frame(&text[..text.len() - 1]).is_err());
    });
}

#[test]
fn a_deep_value_then_a_syntax_error_in_an_outer_map_errors_without_overflowing() {
    on_small_stack(|| {
        let deep = format!("{}{}", "[".repeat(50_000), "]".repeat(50_000));
        let err = parse_frame(&format!(r#"{{"a":{deep},"b":!}}"#)).unwrap_err();
        assert!(!err.to_string().contains("deeper than"), "{err}");
    });
}

#[test]
fn a_repeated_key_replacing_a_deep_value_frees_it_without_recursion() {
    on_small_stack(|| {
        let levels = MAX_FRAME_DEPTH - 1;
        let deep = format!("{}{}", "[".repeat(levels), "]".repeat(levels));
        let frame = parse_frame(&format!(r#"{{"k":{deep},"k":1}}"#)).unwrap();
        assert_eq!(frame["k"], 1);
    });
}

#[test]
fn a_shallow_frame_parses_to_exactly_what_serde_json_gives() {
    let text = r#"{"n":[0,-1,-9223372036854775808,18446744073709551615,1.5,-2.5e300,1e-7],"s":"a\"b\\c\n\u00e9\ud83d\ude00","t":true,"f":false,"z":null,"o":{"x":[],"y":{}},"a":[[1],[{"k":"v"}],[]]}"#;
    let expected: Value = serde_json::from_str(text).unwrap();
    assert_eq!(parse_frame(text).unwrap().into_inner(), expected);
}

#[test]
fn a_frame_nested_past_the_hard_cap_is_refused_before_it_is_parsed() {
    on_small_stack(|| {
        let levels = MAX_FRAME_DEPTH + 1;
        let text = format!("{}{}", "[".repeat(levels), "]".repeat(levels));
        let err = parse_frame(&text).unwrap_err();
        assert!(err.to_string().contains("deeper than"), "{err}");
    });
}

#[test]
fn a_frame_at_the_hard_cap_still_parses_and_reports_its_depth() {
    on_small_stack(|| {
        let text = format!(
            "{}{}",
            "[".repeat(MAX_FRAME_DEPTH),
            "]".repeat(MAX_FRAME_DEPTH)
        );
        assert_eq!(parse_frame(&text).unwrap().depth(), MAX_FRAME_DEPTH);
    });
}

#[test]
fn the_depth_scan_stops_as_soon_as_it_passes_the_cap() {
    assert_eq!(
        frame_depth(&"[".repeat(MAX_FRAME_DEPTH + 50)),
        MAX_FRAME_DEPTH + 1
    );
}

#[test]
fn brackets_inside_strings_and_escaped_quotes_do_not_count_as_depth() {
    let open = "[".repeat(MAX_FRAME_DEPTH + 10);
    let text = format!(r#"{{"k":"{open}\"{open}","b":[1]}}"#);
    let frame = parse_frame(&text).unwrap();
    assert_eq!(frame.depth(), 2);
    assert!(frame.depth() <= MAX_EVENT_DEPTH);
}

#[test]
fn a_string_ending_in_an_escaped_backslash_closes_so_the_next_bracket_counts() {
    let frame = parse_frame(r#"{"a":"x\\","b":[1]}"#).unwrap();
    assert_eq!(frame.depth(), 2);
}

#[test]
fn debug_of_a_100000_level_frame_does_not_recurse() {
    on_small_stack(|| {
        let text = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
        let frame = parse_frame(&text).unwrap();
        assert_eq!(format!("{frame:?}"), "DeepValue(..)");
    });
}
