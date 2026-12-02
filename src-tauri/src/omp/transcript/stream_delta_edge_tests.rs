// #518: sequences and bounds the delta projection must survive: mixed partial/delta frames, missing
// starts, interleaved messages, malformed events, and the per-message byte cap.

use serde_json::{json, Value};

use super::tests::{apply, delta_frame, end, start, text_of};
use super::{
    parse_partial_object, DeltaStream, MAX_CONTENT_INDEX, MAX_MESSAGE_BYTES, MAX_PARTIAL_JSON_TRIM,
    MAX_TRACKED_MESSAGES,
};
use crate::omp::transcript::TranscriptState;

fn text_delta(index: usize, delta: &str) -> Value {
    json!({ "type": "text_delta", "contentIndex": index, "delta": delta })
}

fn tool_delta(index: usize, delta: &str) -> Value {
    json!({ "type": "toolcall_delta", "contentIndex": index, "delta": delta })
}

fn tool_start(index: usize) -> Value {
    json!({ "type": "toolcall_start", "contentIndex": index, "block": { "type": "toolCall", "id": "c1", "name": "edit", "arguments": {} } })
}

/// A full-mode frame: the whole message so far rides along as `partial`.
fn full_partial(id: &str, text: &str) -> Value {
    let message = json!({ "role": "assistant", "content": [{ "type": "text", "text": text }] });
    json!({ "type": "message_update", "messageId": id, "message": message, "assistantMessageEvent": { "type": "text_delta", "contentIndex": 0, "delta": "", "partial": message } })
}

fn streaming(id: &str) -> DeltaStream {
    let mut stream = DeltaStream::default();
    stream.begin(id, None);
    stream
}

fn texts(state: &TranscriptState) -> Vec<(&str, bool)> {
    state.items().iter().filter_map(text_of).collect()
}

#[test]
fn a_delta_after_a_full_partial_waits_for_message_end_instead_of_resetting_the_row() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("m1"),
            full_partial("m1", "head"),
            delta_frame("m1", text_delta(0, "tail")),
        ],
    );
    assert_eq!(texts(&state), [("head", true)]);
    apply(
        &mut state,
        &[end("m1", json!([{ "type": "text", "text": "headtail" }]))],
    );
    assert_eq!(texts(&state), [("headtail", false)]);
}

#[test]
fn a_full_partial_after_deltas_replaces_the_accumulated_row() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[start("m1"), delta_frame("m1", text_delta(0, "ab"))],
    );
    assert_eq!(texts(&state), [("ab", true)]);
    apply(&mut state, &[full_partial("m1", "xyz")]);
    assert_eq!(texts(&state), [("xyz", true)]);
}

#[test]
fn a_null_partial_is_a_delta_frame() {
    let mut state = TranscriptState::new();
    apply(&mut state, &[start("m1")]);
    let mut with_null = delta_frame("m1", text_delta(0, "ab"));
    with_null["assistantMessageEvent"]["partial"] = Value::Null;
    apply(&mut state, &[with_null]);
    assert_eq!(texts(&state), [("ab", true)]);
}

#[test]
fn deltas_for_a_message_that_never_started_build_nothing_until_message_end() {
    let mut state = TranscriptState::new();
    apply(&mut state, &[delta_frame("m1", text_delta(0, "tail"))]);
    assert!(state.items().is_empty());
    apply(
        &mut state,
        &[end("m1", json!([{ "type": "text", "text": "whole" }]))],
    );
    assert_eq!(texts(&state), [("whole", false)]);
}

#[test]
fn a_delta_after_message_end_leaves_the_settled_row_alone() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("m1"),
            delta_frame("m1", text_delta(0, "ab")),
            end("m1", json!([{ "type": "text", "text": "abc" }])),
            delta_frame("m1", text_delta(0, "late")),
        ],
    );
    assert_eq!(texts(&state), [("abc", false)]);
}

#[test]
fn interleaved_messages_each_keep_their_own_text() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("a"),
            start("b"),
            delta_frame("a", text_delta(0, "a1")),
            delta_frame("b", text_delta(0, "b1")),
            delta_frame("a", text_delta(0, "a2")),
        ],
    );
    assert_eq!(texts(&state), [("a1a2", true), ("b1", true)]);
    apply(
        &mut state,
        &[end("b", json!([{ "type": "text", "text": "b1!" }]))],
    );
    apply(&mut state, &[delta_frame("a", text_delta(0, "a3"))]);
    assert_eq!(texts(&state), [("a1a2a3", true), ("b1!", false)]);
}

#[test]
fn frames_for_an_empty_id_or_a_non_assistant_role_build_nothing() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[start(""), delta_frame("", text_delta(0, "orphan"))],
    );
    assert!(state.items().is_empty());
    let mut user = delta_frame("m1", text_delta(0, "typed"));
    user["message"]["role"] = json!("user");
    apply(&mut state, &[start("m1"), user]);
    assert!(state.items().is_empty());
}

#[test]
fn a_content_index_gap_pads_with_inert_blocks() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[start("m1"), delta_frame("m1", text_delta(2, "third"))],
    );
    assert_eq!(texts(&state), [("third", true)]);
    assert_eq!(state.items()[0].id(), "m1:2");
}

#[test]
fn a_start_event_seeds_an_unseen_message_and_restarts_a_known_one() {
    let mut stream = DeltaStream::default();
    let seed = json!({ "type": "start", "message": { "role": "user", "content": [{ "type": "text", "text": "seed" }] } });
    let seeded = stream.apply("m1", &seed).expect("start seeds");
    assert_eq!(seeded["role"], "assistant");
    assert_eq!(seeded["content"][0]["text"], "seed");
    let grown = stream.apply("m1", &text_delta(0, "!")).unwrap();
    assert_eq!(grown["content"][0]["text"], "seed!");
    let restarted = stream
        .apply("m1", &json!({ "type": "start" }))
        .expect("start restarts");
    assert_eq!(restarted["content"], json!([]));
}

#[test]
fn begin_ignores_a_non_assistant_message_and_an_empty_id() {
    let mut stream = DeltaStream::default();
    stream.begin("u1", Some(&json!({ "role": "user", "content": [] })));
    stream.begin("", None);
    assert!(stream.apply("u1", &text_delta(0, "x")).is_none());
    assert!(stream.apply("", &text_delta(0, "x")).is_none());
}

#[test]
fn malformed_events_change_nothing() {
    let past_max = MAX_CONTENT_INDEX + 1;
    for (name, event) in [
        ("unknown kind", json!({ "type": "done", "contentIndex": 0 })),
        ("missing type", json!({ "contentIndex": 0, "delta": "x" })),
        (
            "missing contentIndex",
            json!({ "type": "text_delta", "delta": "x" }),
        ),
        (
            "negative contentIndex",
            json!({ "type": "text_delta", "contentIndex": -1, "delta": "x" }),
        ),
        ("contentIndex past the max", text_delta(past_max, "x")),
        (
            "text_delta without delta",
            json!({ "type": "text_delta", "contentIndex": 0 }),
        ),
        (
            "thinking_delta non-string",
            json!({ "type": "thinking_delta", "contentIndex": 0, "delta": 5 }),
        ),
        (
            "toolcall_delta without delta",
            json!({ "type": "toolcall_delta", "contentIndex": 0 }),
        ),
        (
            "text_end without content",
            json!({ "type": "text_end", "contentIndex": 0 }),
        ),
        (
            "image_end without content",
            json!({ "type": "image_end", "contentIndex": 0 }),
        ),
        (
            "image_end null content",
            json!({ "type": "image_end", "contentIndex": 0, "content": null }),
        ),
        (
            "toolcall_end without toolCall",
            json!({ "type": "toolcall_end", "contentIndex": 0 }),
        ),
    ] {
        let mut stream = streaming("m1");
        assert!(stream.apply("m1", &event).is_none(), "{name}");
        let after = stream.apply("m1", &json!({ "type": "unknown" }));
        assert!(after.is_none(), "{name}");
        let grown = stream.apply("m1", &text_delta(0, "ok")).unwrap();
        assert_eq!(
            grown["content"],
            json!([{ "type": "text", "text": "ok" }]),
            "{name}"
        );
    }
}

#[test]
fn the_highest_allowed_content_index_is_accepted() {
    let mut stream = streaming("m1");
    let message = stream
        .apply("m1", &text_delta(MAX_CONTENT_INDEX, "x"))
        .unwrap();
    assert_eq!(
        message["content"].as_array().unwrap().len(),
        MAX_CONTENT_INDEX + 1
    );
}

#[test]
fn image_end_stores_the_block_and_pads_before_it() {
    let mut stream = streaming("m1");
    let image = json!({ "type": "image", "mimeType": "image/png" });
    let event = json!({ "type": "image_end", "contentIndex": 2, "content": image });
    let message = stream.apply("m1", &event).unwrap();
    assert_eq!(message["content"], json!([null, null, image]));
}

#[test]
fn a_tool_delta_before_its_start_builds_the_tool_block() {
    let mut stream = streaming("m1");
    let message = stream.apply("m1", &tool_delta(0, r#"{"path":"a"#)).unwrap();
    assert_eq!(message["content"][0]["type"], "toolCall");
    assert_eq!(message["content"][0]["arguments"], json!({ "path": "a" }));
}

#[test]
fn an_unparseable_tool_delta_keeps_the_arguments_already_shown() {
    let mut stream = streaming("m1");
    stream.apply("m1", &tool_start(0));
    stream.apply("m1", &tool_delta(0, r#"{"path":"a""#));
    // Longer than the parser's trim limit, so the half-received key cannot be trimmed away.
    let key = "k".repeat(MAX_PARTIAL_JSON_TRIM + 6);
    assert!(stream
        .apply("m1", &tool_delta(0, &format!(r#","{key}"#)))
        .is_none());
    assert_eq!(
        stream.messages["m1"].message["content"][0]["arguments"],
        json!({ "path": "a" })
    );
    // Padded past the re-parse stride so this delta is the one that gets parsed.
    let rest = format!(r#"":1}}{}"#, " ".repeat(32));
    let message = stream.apply("m1", &tool_delta(0, &rest)).unwrap();
    assert_eq!(
        message["content"][0]["arguments"],
        json!({ "path": "a", key: 1 })
    );
}

#[test]
fn a_new_block_at_an_index_drops_the_tool_json_gathered_there() {
    let mut stream = streaming("m1");
    stream.apply("m1", &tool_start(0));
    stream.apply("m1", &tool_delta(0, r#"{"a":"x""#));
    stream.apply(
        "m1",
        &json!({ "type": "text_start", "contentIndex": 0, "block": { "type": "text", "text": "" } }),
    );
    let message = stream.apply("m1", &tool_delta(0, r#"{"b":1}"#)).unwrap();
    assert_eq!(message["content"][0]["arguments"], json!({ "b": 1 }));

    stream.apply("m1", &text_delta(0, "t"));
    let message = stream.apply("m1", &tool_delta(0, r#"{"c":2}"#)).unwrap();
    assert_eq!(message["content"][0]["arguments"], json!({ "c": 2 }));
}

#[test]
fn tool_arguments_are_reparsed_geometrically_and_never_shrink() {
    let mut stream = streaming("m1");
    let args = format!(r#"{{"k":"{}"#, "v".repeat(2000));
    let (mut shown, mut updates) = (0, 0);
    for byte in args.as_bytes().chunks(1) {
        let delta = std::str::from_utf8(byte).unwrap();
        if let Some(message) = stream.apply("m1", &tool_delta(0, delta)) {
            updates += 1;
            let len = message["content"][0]["arguments"]["k"]
                .as_str()
                .map_or(0, str::len);
            assert!(len >= shown, "arguments shrank from {shown} to {len}");
            shown = len;
        }
    }
    assert!(updates < 100, "{updates} reparses for 2000 one-byte deltas");
    assert!(shown > 1500, "shown arguments lag too far behind: {shown}");
}

#[test]
fn the_per_message_cap_drops_deltas_for_good_until_the_message_ends() {
    let mut stream = streaming("m1");
    let almost = "x".repeat(MAX_MESSAGE_BYTES - 1);
    assert!(stream.apply("m1", &text_delta(0, &almost)).is_some());
    assert!(stream.apply("m1", &text_delta(0, "0123456789")).is_none());
    // A delta small enough to fit must not fill the hole the refused one left.
    assert!(stream.apply("m1", &text_delta(0, "y")).is_none());
    assert!(stream.apply("m1", &tool_delta(1, r#"{"a":1}"#)).is_none());
    stream.finish("m1");
    stream.begin("m1", None);
    assert!(stream.apply("m1", &text_delta(0, "fresh")).is_some());
}

#[test]
fn deltas_up_to_the_cap_are_all_accepted() {
    let mut stream = streaming("m1");
    let chunk = "x".repeat(1024 * 1024);
    for _ in 0..MAX_MESSAGE_BYTES / chunk.len() {
        assert!(stream.apply("m1", &text_delta(0, &chunk)).is_some());
    }
    assert!(stream.apply("m1", &text_delta(0, "!")).is_none());
}

#[test]
fn tracking_more_messages_than_the_bound_forgets_the_older_ones() {
    let mut stream = DeltaStream::default();
    for n in 0..=MAX_TRACKED_MESSAGES {
        stream.begin(&format!("m{n}"), None);
    }
    assert!(stream.apply("m0", &text_delta(0, "x")).is_none());
    assert!(stream
        .apply(&format!("m{MAX_TRACKED_MESSAGES}"), &text_delta(0, "x"))
        .is_some());
}

#[test]
fn partial_json_survives_multibyte_text_and_honours_the_trim_limit() {
    let key = |n: usize, ch: &str| format!(r#"{{"a":1,"{}""#, ch.repeat(n));
    // 3 trims (closing quote, opening quote, comma) plus one per key char reach `{"a":1`.
    let (fits, too_long) = (key(61, "é"), key(62, "é"));
    for (name, raw, want) in [
        (
            "cjk string",
            r#"{"a":"日本語"#.to_string(),
            Some(json!({ "a": "日本語" })),
        ),
        (
            "emoji string",
            r#"{"a":"🦀"#.to_string(),
            Some(json!({ "a": "🦀" })),
        ),
        (
            "multibyte dangling key",
            r#"{"a":1,"キー""#.to_string(),
            Some(json!({ "a": 1 })),
        ),
        ("key at the trim limit", fits, Some(json!({ "a": 1 }))),
        ("key past the trim limit", too_long, None),
    ] {
        assert_eq!(parse_partial_object(&raw), want, "{name}");
    }
}
