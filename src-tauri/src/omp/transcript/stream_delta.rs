// Rebuilds the streaming assistant message from OMP's `messageUpdates: "delta"` frames (#518).
// In delta mode `assistantMessageEvent.partial` is absent, so the message is accumulated here and
// handed to the same snapshot builder a full-mode `partial` goes to. `message_end` stays authoritative.

use std::collections::HashMap;

use serde_json::{json, Value};

/// Past this a `contentIndex` is treated as garbage rather than padded out to.
const MAX_CONTENT_INDEX: usize = 4096;
/// Characters trimmed off a half-received tool-argument JSON before giving up on that frame.
const MAX_PARTIAL_JSON_TRIM: usize = 64;
/// Delta bytes kept per message. Past it deltas are dropped until `message_end` settles the row, so a
/// runaway stream cannot grow this state without bound.
const MAX_MESSAGE_BYTES: usize = 8 * 1024 * 1024;
/// Tool-argument JSON longer than this is no longer re-parsed per delta; `toolcall_end` carries the final arguments.
const MAX_TOOL_ARGS_PARSE_BYTES: usize = 1024 * 1024;
/// Tool arguments are re-parsed once they have grown by 1/this of what the last parse saw, which keeps the
/// total parse work linear in the argument size instead of quadratic in the delta count.
const TOOL_REPARSE_DIVISOR: usize = 8;
/// OMP interleaves records (advisor cards, IRC) with a streaming reply, so a few messages stream at once;
/// more than this means `message_end` frames were lost.
const MAX_TRACKED_MESSAGES: usize = 16;

/// Streaming assistant messages rebuilt from delta frames, keyed by `messageId` because OMP interleaves them.
/// A delta for an id whose `message_start` was never seen (reattach, replay, late filter ack) is skipped until
/// its `message_end`: guessing would reset the row already on screen to just the tail.
#[derive(Default)]
pub(super) struct DeltaStream {
    messages: HashMap<String, StreamingMessage>,
}

struct StreamingMessage {
    /// `{ role: "assistant", content: [...] }`.
    message: Value,
    /// Raw argument JSON received so far, per `toolCall` content index.
    tool_json: HashMap<usize, ToolJson>,
    /// Delta bytes accepted so far, against `MAX_MESSAGE_BYTES`.
    bytes: usize,
    /// Sticky: once one delta was refused every later one is, or the text would have holes.
    capped: bool,
}

#[derive(Default)]
struct ToolJson {
    raw: String,
    /// `raw.len()` at the last parse attempt.
    parsed_len: usize,
}

impl DeltaStream {
    /// Registers a streaming assistant message from its `message_start` frame.
    pub(super) fn begin(&mut self, message_id: &str, message: Option<&Value>) {
        let role = message.and_then(|m| m.get("role")).and_then(Value::as_str);
        if message_id.is_empty() || role.is_some_and(|role| role != "assistant") {
            return;
        }
        self.insert(message_id, StreamingMessage::seeded(message));
    }

    /// Forgets a message once `message_end` (or a full `partial` snapshot, which owns the row) settles it.
    pub(super) fn finish(&mut self, message_id: &str) {
        self.messages.remove(message_id);
    }

    /// Folds one `assistantMessageEvent` in; returns the rebuilt message, or `None` when the event
    /// changes nothing the transcript shows.
    pub(super) fn apply(&mut self, message_id: &str, event: &Value) -> Option<&Value> {
        let kind = event.get("type").and_then(Value::as_str)?;
        if kind == "start" {
            self.insert(message_id, StreamingMessage::seeded(event.get("message")));
            return self.messages.get(message_id).map(|m| &m.message);
        }
        let entry = self.messages.get_mut(message_id)?;
        entry.apply_event(kind, event).then_some(&entry.message)
    }

    fn insert(&mut self, message_id: &str, message: StreamingMessage) {
        if !self.messages.contains_key(message_id) && self.messages.len() >= MAX_TRACKED_MESSAGES {
            self.messages.clear();
        }
        self.messages.insert(message_id.to_string(), message);
    }
}

impl StreamingMessage {
    fn seeded(message: Option<&Value>) -> Self {
        let mut message = match message {
            Some(message) if message.is_object() => message.clone(),
            _ => json!({}),
        };
        message["role"] = json!("assistant");
        if !message["content"].is_array() {
            message["content"] = json!([]);
        }
        Self {
            message,
            tool_json: HashMap::new(),
            bytes: 0,
            capped: false,
        }
    }

    fn apply_event(&mut self, kind: &str, event: &Value) -> bool {
        let Some(index) = event
            .get("contentIndex")
            .and_then(Value::as_u64)
            .and_then(|i| usize::try_from(i).ok())
            .filter(|i| *i <= MAX_CONTENT_INDEX)
        else {
            return false;
        };
        match kind {
            "text_start" => self.start_block(index, event, "text"),
            "thinking_start" => self.start_block(index, event, "thinking"),
            "toolcall_start" => self.start_block(index, event, "toolCall"),
            "text_delta" => self.append(index, event, "text"),
            "thinking_delta" => self.append(index, event, "thinking"),
            "toolcall_delta" => self.append_tool_args(index, event),
            "text_end" => self.end_text(index, event, "text"),
            "thinking_end" => self.end_text(index, event, "thinking"),
            "toolcall_end" => self.replace_block(index, event.get("toolCall")),
            "image_end" => self.replace_block(index, event.get("content")),
            _ => false,
        }
    }

    /// Whether `len` more delta bytes fit the per-message budget.
    fn reserve(&mut self, len: usize) -> bool {
        if self.capped || self.bytes.saturating_add(len) > MAX_MESSAGE_BYTES {
            self.capped = true;
            return false;
        }
        self.bytes += len;
        true
    }

    /// Replaces the block at `index`; any tool JSON gathered for the old block belongs to it, not the new one.
    fn set_block(&mut self, index: usize, block: Value) {
        self.tool_json.remove(&index);
        *block_at(&mut self.message, index) = block;
    }

    fn start_block(&mut self, index: usize, event: &Value, part_type: &str) -> bool {
        let block = match event.get("block") {
            Some(block) if block.is_object() => block.clone(),
            _ => empty_block(part_type),
        };
        self.set_block(index, block);
        true
    }

    fn append(&mut self, index: usize, event: &Value, part_type: &str) -> bool {
        let Some(delta) = event.get("delta").and_then(Value::as_str) else {
            return false;
        };
        if !self.reserve(delta.len()) {
            return false;
        }
        let block = block_at(&mut self.message, index);
        if block.get("type").and_then(Value::as_str) != Some(part_type) {
            *block = empty_block(part_type);
            self.tool_json.remove(&index);
        }
        let block = block_at(&mut self.message, index);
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
        if !self.reserve(delta.len()) {
            return false;
        }
        let tool = self.tool_json.entry(index).or_default();
        tool.raw.push_str(delta);
        let len = tool.raw.len();
        // The arguments shown stay as they were between parses, so they only ever grow.
        if len > MAX_TOOL_ARGS_PARSE_BYTES
            || len - tool.parsed_len < tool.parsed_len / TOOL_REPARSE_DIVISOR
        {
            return false;
        }
        tool.parsed_len = len;
        let parsed = parse_partial_object(&tool.raw);
        let block = block_at(&mut self.message, index);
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
        self.set_block(index, block);
        true
    }

    fn replace_block(&mut self, index: usize, block: Option<&Value>) -> bool {
        match block {
            Some(block) if !block.is_null() => {
                self.set_block(index, block.clone());
                true
            }
            _ => false,
        }
    }
}

fn block_at(message: &mut Value, index: usize) -> &mut Value {
    let content = message["content"]
        .as_array_mut()
        .expect("StreamingMessage keeps `content` an array");
    if content.len() <= index {
        // Unknown part types are ignored by the builder, so `Null` padding is inert.
        content.resize(index + 1, Value::Null);
    }
    &mut content[index]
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
#[path = "stream_delta_edge_tests.rs"]
mod edge_tests;
#[cfg(test)]
#[path = "stream_delta_tests.rs"]
mod tests;
