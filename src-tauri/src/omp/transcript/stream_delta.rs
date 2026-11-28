// Rebuilds the streaming assistant message from OMP's `messageUpdates: "delta"` frames (#518).
// In delta mode `assistantMessageEvent.partial` is absent, so the message is accumulated here and
// handed to the same snapshot builder a full-mode `partial` goes to. `message_end` stays authoritative.

use std::collections::HashMap;

use serde_json::{json, Value};

/// Past this a `contentIndex` is treated as garbage rather than padded out to.
const MAX_CONTENT_INDEX: usize = 4096;
/// Characters trimmed off a half-received tool-argument JSON before giving up on that frame.
const MAX_PARTIAL_JSON_TRIM: usize = 64;

#[derive(Default)]
pub(super) struct DeltaStream {
    message_id: String,
    /// `{ role: "assistant", content: [...] }`; `Null` until the first delta of a message.
    message: Value,
    /// Raw argument JSON received so far, per `toolCall` content index.
    tool_json: HashMap<usize, String>,
}

impl DeltaStream {
    pub(super) fn clear(&mut self) {
        self.message_id.clear();
        self.message = Value::Null;
        self.tool_json.clear();
    }

    /// Folds one `assistantMessageEvent` in; returns the rebuilt message, or `None` when the event
    /// changes nothing the transcript shows.
    pub(super) fn apply(&mut self, message_id: &str, event: &Value) -> Option<&Value> {
        if self.message_id != message_id || !self.message.is_object() {
            self.clear();
            self.message_id = message_id.to_string();
            self.message = json!({ "role": "assistant", "content": [] });
        }
        let kind = event.get("type").and_then(Value::as_str)?;
        if kind == "start" {
            self.restart(event);
            return Some(&self.message);
        }
        let index = event
            .get("contentIndex")
            .and_then(Value::as_u64)
            .map(|i| i as usize)
            .filter(|i| *i <= MAX_CONTENT_INDEX)?;
        let changed = match kind {
            "text_start" => self.start_block(index, event, "text"),
            "thinking_start" => self.start_block(index, event, "thinking"),
            "toolcall_start" => {
                self.tool_json.remove(&index);
                self.start_block(index, event, "toolCall")
            }
            "text_delta" => self.append(index, event, "text"),
            "thinking_delta" => self.append(index, event, "thinking"),
            "toolcall_delta" => self.append_tool_args(index, event),
            "text_end" => self.end_text(index, event, "text"),
            "thinking_end" => self.end_text(index, event, "thinking"),
            "toolcall_end" => {
                self.tool_json.remove(&index);
                self.replace_block(index, event.get("toolCall"))
            }
            "image_end" => self.replace_block(index, event.get("content")),
            _ => false,
        };
        changed.then_some(&self.message)
    }

    fn restart(&mut self, event: &Value) {
        self.tool_json.clear();
        self.message = match event.get("message") {
            Some(message) if message.is_object() => message.clone(),
            _ => json!({}),
        };
        self.message["role"] = json!("assistant");
        if !self.message["content"].is_array() {
            self.message["content"] = json!([]);
        }
    }

    fn block_mut(&mut self, index: usize) -> &mut Value {
        let content = self.message["content"]
            .as_array_mut()
            .expect("DeltaStream keeps `content` an array");
        if content.len() <= index {
            // Unknown part types are ignored by the builder, so `Null` padding is inert.
            content.resize(index + 1, Value::Null);
        }
        &mut content[index]
    }

    fn start_block(&mut self, index: usize, event: &Value, part_type: &str) -> bool {
        let block = match event.get("block") {
            Some(block) if block.is_object() => block.clone(),
            _ => empty_block(part_type),
        };
        *self.block_mut(index) = block;
        true
    }

    fn append(&mut self, index: usize, event: &Value, part_type: &str) -> bool {
        let Some(delta) = event.get("delta").and_then(Value::as_str) else {
            return false;
        };
        let block = self.block_mut(index);
        if block.get("type").and_then(Value::as_str) != Some(part_type) {
            *block = empty_block(part_type);
        }
        match block.get_mut(part_type) {
            Some(Value::String(text)) => text.push_str(delta),
            _ => block[part_type] = json!(delta),
        }
        true
    }

    fn append_tool_args(&mut self, index: usize, event: &Value) -> bool {
        let Some(delta) = event.get("delta").and_then(Value::as_str) else {
            return false;
        };
        let raw = self.tool_json.entry(index).or_default();
        raw.push_str(delta);
        let parsed = parse_partial_object(raw);
        let block = self.block_mut(index);
        if block.get("type").and_then(Value::as_str) != Some("toolCall") {
            *block = empty_block("toolCall");
        }
        match parsed {
            Some(arguments) => {
                block["arguments"] = arguments;
                true
            }
            // Mid-token fragment: keep the arguments already shown.
            None => false,
        }
    }

    fn end_text(&mut self, index: usize, event: &Value, part_type: &str) -> bool {
        let Some(content) = event.get("content").and_then(Value::as_str) else {
            return false;
        };
        let mut block = match event.get("block") {
            Some(block) if block.is_object() => block.clone(),
            _ => empty_block(part_type),
        };
        block[part_type] = json!(content);
        *self.block_mut(index) = block;
        true
    }

    fn replace_block(&mut self, index: usize, block: Option<&Value>) -> bool {
        match block {
            Some(block) if !block.is_null() => {
                *self.block_mut(index) = block.clone();
                true
            }
            _ => false,
        }
    }
}

fn empty_block(part_type: &str) -> Value {
    match part_type {
        "toolCall" => json!({ "type": "toolCall", "id": "", "name": "", "arguments": {} }),
        "thinking" => json!({ "type": "thinking", "thinking": "" }),
        _ => json!({ "type": "text", "text": "" }),
    }
}

/// Parses the arguments object of a tool call whose JSON has only partly arrived. Closes whatever is
/// open, trimming a dangling key, colon or half-typed literal first. `None` when nothing parses.
fn parse_partial_object(raw: &str) -> Option<Value> {
    let mut end = raw.len();
    for _ in 0..=MAX_PARTIAL_JSON_TRIM {
        if let Ok(value @ Value::Object(_)) = serde_json::from_str(&close_open_json(&raw[..end])) {
            return Some(value);
        }
        end = raw[..end].char_indices().next_back()?.0;
    }
    None
}

fn close_open_json(prefix: &str) -> String {
    let mut closers: Vec<char> = Vec::new();
    let mut in_string = false;
    let mut escaped = false;
    for ch in prefix.chars() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => closers.push('}'),
            '[' => closers.push(']'),
            '}' | ']' => {
                closers.pop();
            }
            _ => {}
        }
    }
    let mut closed = String::with_capacity(prefix.len() + closers.len() + 1);
    closed.push_str(prefix);
    if in_string {
        closed.push('"');
    }
    closed.extend(closers.iter().rev());
    closed
}

#[cfg(test)]
#[path = "stream_delta_tests.rs"]
mod tests;
