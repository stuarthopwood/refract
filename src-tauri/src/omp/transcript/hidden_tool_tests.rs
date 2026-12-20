// A `todo` call in an older transcript or a live frame stays out of the chat rows.

use serde_json::{json, Value};

use super::{TranscriptItem, TranscriptState};

fn todo_start() -> Value {
    json!({
        "type": "tool_execution_start", "toolCallId": "todo-1", "toolName": "todo",
        "args": { "ops": [{ "op": "init" }] }
    })
}

fn todo_end(is_error: bool) -> Value {
    json!({
        "type": "tool_execution_end", "toolCallId": "todo-1", "toolName": "todo",
        "isError": is_error,
        "result": {
            "content": [{ "type": "text", "text": "list updated" }],
            "details": { "phases": [{ "name": "Build", "tasks": [{ "content": "a", "status": "pending" }] }] }
        }
    })
}

#[test]
fn a_successful_todo_call_adds_no_tool_row() {
    let mut state = TranscriptState::new();
    state.apply_frame(&todo_start(), false);
    state.apply_frame(&todo_end(false), false);
    assert!(state.items().is_empty(), "{:?}", state.items());
}

#[test]
fn a_failed_todo_call_surfaces_a_notice_not_a_tool_row() {
    let mut state = TranscriptState::new();
    state.apply_frame(&todo_start(), false);
    state.apply_frame(&todo_end(true), false);
    assert!(!state.items().is_empty());
    assert!(state
        .items()
        .iter()
        .all(|item| matches!(item.as_ref(), TranscriptItem::Notice { .. })));
}
