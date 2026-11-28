// #518: the delta projection of `message_update` must build the same rows as full `partial` snapshots.

use std::sync::Arc;

use serde_json::{json, Value};

use super::parse_partial_object;
use crate::omp::transcript::{ToolStatus, TranscriptItem, TranscriptState};

fn start(id: &str) -> Value {
    json!({ "type": "message_start", "messageId": id, "message": { "role": "assistant", "content": [] } })
}

fn delta_frame(id: &str, event: Value) -> Value {
    json!({ "type": "message_update", "messageId": id, "message": { "role": "assistant" }, "assistantMessageEvent": event })
}

fn end(id: &str, content: Value) -> Value {
    json!({ "type": "message_end", "messageId": id, "message": { "role": "assistant", "content": content, "stopReason": "stop" } })
}

fn apply(state: &mut TranscriptState, frames: &[Value]) {
    for frame in frames {
        state.apply_frame(frame, false);
    }
}

fn text_of(item: &Arc<TranscriptItem>) -> Option<(&str, bool)> {
    match &**item {
        TranscriptItem::AssistantText {
            text, streaming, ..
        } => Some((text, *streaming)),
        _ => None,
    }
}

fn thinking_of(item: &Arc<TranscriptItem>) -> Option<(&str, bool)> {
    match &**item {
        TranscriptItem::Thinking {
            text, streaming, ..
        } => Some((text, *streaming)),
        _ => None,
    }
}

#[test]
fn text_deltas_accumulate_then_message_end_settles() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("m1"),
            delta_frame(
                "m1",
                json!({ "type": "text_start", "contentIndex": 0, "block": { "type": "text", "text": "" } }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "text_delta", "contentIndex": 0, "delta": "Hel" }),
            ),
        ],
    );
    assert_eq!(text_of(&state.items()[0]), Some(("Hel", true)));
    apply(
        &mut state,
        &[delta_frame(
            "m1",
            json!({ "type": "text_delta", "contentIndex": 0, "delta": "lo" }),
        )],
    );
    assert_eq!(text_of(&state.items()[0]), Some(("Hello", true)));
    apply(
        &mut state,
        &[end("m1", json!([{ "type": "text", "text": "Hello!" }]))],
    );
    assert_eq!(state.items().len(), 1);
    assert_eq!(text_of(&state.items()[0]), Some(("Hello!", false)));
}

#[test]
fn thinking_then_text_blocks_keep_their_own_indexes() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("m1"),
            delta_frame(
                "m1",
                json!({ "type": "thinking_start", "contentIndex": 0, "block": { "type": "thinking", "thinking": "" } }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "thinking_delta", "contentIndex": 0, "delta": "hmm " }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "thinking_delta", "contentIndex": 0, "delta": "ok" }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "thinking_end", "contentIndex": 0, "content": "hmm ok", "block": { "type": "thinking", "thinkingSignature": "sig" } }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "text_start", "contentIndex": 1, "block": { "type": "text", "text": "" } }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "text_delta", "contentIndex": 1, "delta": "Answer" }),
            ),
        ],
    );
    assert_eq!(thinking_of(&state.items()[0]), Some(("hmm ok", true)));
    assert_eq!(text_of(&state.items()[1]), Some(("Answer", true)));
    assert_eq!(state.items()[1].id(), "m1:1");
}

#[test]
fn tool_call_arguments_stream_from_json_fragments() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("m1"),
            delta_frame(
                "m1",
                json!({ "type": "toolcall_start", "contentIndex": 0, "block": { "type": "toolCall", "id": "call-1", "name": "read", "arguments": {} } }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "toolcall_delta", "contentIndex": 0, "delta": "{\"path\":\"src/ma" }),
            ),
        ],
    );
    let args_of = |state: &TranscriptState| match &*state.items()[0] {
        TranscriptItem::Tool { args, tool, .. } => Some((tool.clone(), args.clone())),
        _ => None,
    };
    assert_eq!(
        args_of(&state),
        Some(("read".into(), json!({ "path": "src/ma" })))
    );
    apply(
        &mut state,
        &[delta_frame(
            "m1",
            json!({ "type": "toolcall_delta", "contentIndex": 0, "delta": "in.rs\",\"sel\":\"L1" }),
        )],
    );
    assert_eq!(
        args_of(&state),
        Some(("read".into(), json!({ "path": "src/main.rs", "sel": "L1" })))
    );
    apply(
        &mut state,
        &[delta_frame(
            "m1",
            json!({ "type": "toolcall_end", "contentIndex": 0, "toolCall": { "type": "toolCall", "id": "call-1", "name": "read", "arguments": { "path": "src/main.rs", "sel": "L1-L9" } } }),
        )],
    );
    assert_eq!(
        args_of(&state),
        Some((
            "read".into(),
            json!({ "path": "src/main.rs", "sel": "L1-L9" })
        ))
    );
}

#[test]
fn message_end_is_authoritative_over_the_accumulated_content() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            start("m1"),
            delta_frame(
                "m1",
                json!({ "type": "text_delta", "contentIndex": 0, "delta": "edit payload text" }),
            ),
            end(
                "m1",
                json!([{ "type": "toolCall", "id": "c1", "name": "edit", "arguments": { "path": "a" } }]),
            ),
        ],
    );
    assert_eq!(state.items().len(), 1);
    assert!(matches!(
        &*state.items()[0],
        TranscriptItem::Tool {
            status: ToolStatus::Running,
            ..
        }
    ));
}

#[test]
fn delta_and_full_projections_build_the_same_text() {
    let mut delta = TranscriptState::new();
    apply(
        &mut delta,
        &[
            start("m1"),
            delta_frame(
                "m1",
                json!({ "type": "text_delta", "contentIndex": 0, "delta": "ab" }),
            ),
            delta_frame(
                "m1",
                json!({ "type": "text_delta", "contentIndex": 0, "delta": "cd" }),
            ),
        ],
    );
    let mut full = TranscriptState::new();
    apply(
        &mut full,
        &[
            start("m1"),
            json!({ "type": "message_update", "messageId": "m1", "message": { "role": "assistant", "content": [{ "type": "text", "text": "abcd" }] }, "assistantMessageEvent": { "type": "text_delta", "contentIndex": 0, "delta": "cd", "partial": { "role": "assistant", "content": [{ "type": "text", "text": "abcd" }] } } }),
        ],
    );
    assert_eq!(text_of(&delta.items()[0]), text_of(&full.items()[0]));
}

#[test]
fn a_new_message_id_does_not_inherit_the_previous_blocks() {
    let mut state = TranscriptState::new();
    apply(
        &mut state,
        &[
            delta_frame(
                "m1",
                json!({ "type": "text_delta", "contentIndex": 0, "delta": "one" }),
            ),
            delta_frame(
                "m2",
                json!({ "type": "text_delta", "contentIndex": 0, "delta": "two" }),
            ),
        ],
    );
    let texts: Vec<_> = state.items().iter().filter_map(text_of).collect();
    assert_eq!(texts, vec![("one", true), ("two", true)]);
}

#[test]
fn partial_json_closes_whatever_is_open() {
    for (raw, want) in [
        (r#"{"a":"x"#, Some(json!({ "a": "x" }))),
        (r#"{"a":1,"b":[1,2"#, Some(json!({ "a": 1, "b": [1, 2] }))),
        (r#"{"a":1,"b""#, Some(json!({ "a": 1 }))),
        (r#"{"a":1,"b":"#, Some(json!({ "a": 1 }))),
        (r#"{"a":tru"#, Some(json!({}))),
        (r#"{"a":"line\"#, Some(json!({ "a": "line" }))),
        (r#"{"a":"é\u00"#, Some(json!({ "a": "é" }))),
        (r#"{"a":{"b":"c"#, Some(json!({ "a": { "b": "c" } }))),
        ("", None),
    ] {
        assert_eq!(parse_partial_object(raw), want, "input: {raw}");
    }
}

// Bytes for one turn. "wire" is OMP's stdout into Refract (what the option shrinks); "ipc" is the
// uncoalesced transcript patches Refract emits to the frontend (the builder yields the same rows either way).
struct TurnBytes {
    wire: usize,
    ipc: usize,
}

fn chunks(text: &str, size: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    chars.chunks(size).map(|c| c.iter().collect()).collect()
}

/// Streams one block (`kind` is "text" or "thinking") in `size`-char deltas, in either projection.
fn stream_bytes(kind: &str, body: &str, size: usize, delta_mode: bool) -> TurnBytes {
    let field = if kind == "text" { "text" } else { "thinking" };
    let mut state = TranscriptState::new();
    let mut bytes = TurnBytes { wire: 0, ipc: 0 };
    let mut frames = vec![
        start("m1"),
        delta_frame(
            "m1",
            json!({ "type": format!("{kind}_start"), "contentIndex": 0, "block": { "type": kind, field: "" } }),
        ),
    ];
    let mut so_far = String::new();
    for piece in chunks(body, size) {
        so_far.push_str(&piece);
        let mut event =
            json!({ "type": format!("{kind}_delta"), "contentIndex": 0, "delta": piece });
        let mut message = json!({ "role": "assistant" });
        if !delta_mode {
            let partial =
                json!({ "role": "assistant", "content": [{ "type": kind, field: so_far }] });
            event["partial"] = partial.clone();
            message = partial;
        }
        frames.push(json!({ "type": "message_update", "messageId": "m1", "message": message, "assistantMessageEvent": event }));
    }
    frames.push(end("m1", json!([{ "type": kind, field: so_far }])));
    for frame in &frames {
        bytes.wire += serde_json::to_vec(frame).unwrap().len() + 1;
        let before: Vec<_> = state.items().to_vec();
        state.apply_frame(frame, false);
        for op in crate::omp::diff::diff_transcript(&before, state.items()) {
            bytes.ipc += serde_json::to_vec(&op).unwrap().len();
        }
    }
    bytes
}

#[test]
fn delta_mode_cuts_wire_bytes_and_leaves_ipc_bytes_unchanged() {
    let long_answer = "The quick brown fox jumps over the lazy dog. ".repeat(450); // ~20 KB
    let reasoning = "Consider the constraints, then weigh the options again. ".repeat(900); // ~50 KB
    for (name, kind, body, size) in [
        ("long answer", "text", &long_answer, 8),
        ("thinking-heavy", "thinking", &reasoning, 12),
    ] {
        let full = stream_bytes(kind, body, size, false);
        let delta = stream_bytes(kind, body, size, true);
        println!(
            "{name}: body {} B | wire full {} -> delta {} ({:.1}x) | ipc full {} -> delta {}",
            body.len(),
            full.wire,
            delta.wire,
            full.wire as f64 / delta.wire as f64,
            full.ipc,
            delta.ipc
        );
        assert!(delta.wire * 20 < full.wire, "{name}: delta wire not small");
        assert_eq!(delta.ipc, full.ipc, "{name}: same rows, same patches");
    }
}
