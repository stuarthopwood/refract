// Parsing and freeing of OMP frames. A `get_tree` answer for a long Conversation nests two JSON
// levels per message, far past serde_json's 128-level limit and a 2 MiB thread stack.

use std::fmt;
use std::ops::Deref;

use serde::de::{Deserializer, MapAccess, SeqAccess, Visitor};
use serde::Deserialize;
use serde_json::{Map, Number, Value};

/// The deepest a non-`response` frame may nest; matches serde_json's default limit.
pub(super) const MAX_EVENT_DEPTH: usize = 128;

/// The deepest any frame may nest (about 50,000 messages), so a hostile or buggy child cannot make
/// the parse allocate without bound.
pub(super) const MAX_FRAME_DEPTH: usize = 100_000;

/// A parsed frame that is freed without recursion, so any exit path can drop it.
pub struct DeepValue {
    value: Value,
    depth: usize,
}

impl Deref for DeepValue {
    type Target = Value;

    fn deref(&self) -> &Value {
        &self.value
    }
}

fn is_container(value: &Value) -> bool {
    matches!(value, Value::Array(_) | Value::Object(_))
}

impl Drop for DeepValue {
    // Value's own drop recurses once per level; a value with nested containers is walked on the heap.
    fn drop(&mut self) {
        let nested = match &self.value {
            Value::Array(items) => items.iter().any(is_container),
            Value::Object(map) => map.values().any(is_container),
            _ => false,
        };
        if !nested {
            return;
        }
        let mut stack = vec![std::mem::take(&mut self.value)];
        while let Some(value) = stack.pop() {
            match value {
                Value::Array(items) => stack.extend(items.into_iter().filter(is_container)),
                Value::Object(map) => {
                    stack.extend(map.into_iter().map(|(_, child)| child).filter(is_container));
                }
                _ => {}
            }
        }
    }
}

impl fmt::Debug for DeepValue {
    // Value's own Debug recurses, so a failed assertion on a deep frame would overflow the stack.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("DeepValue(..)")
    }
}

impl DeepValue {
    /// A value whose depth `parse_frame` fills in once the whole frame has parsed.
    fn shallow(value: Value) -> Self {
        DeepValue { value, depth: 0 }
    }

    /// How many containers deep the frame nests, as scanned before it was parsed.
    pub fn depth(&self) -> usize {
        self.depth
    }

    /// The frame as a plain `Value`; only for one already checked to be shallow.
    pub(super) fn into_inner(mut self) -> Value {
        std::mem::take(&mut self.value)
    }
}

impl<'de> Deserialize<'de> for DeepValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(DeepVisitor)
    }
}

/// Builds a `Value` with every container under construction held in a `DeepValue`, so a syntax error
/// after a deep subtree frees the partly built outer container iteratively.
struct DeepVisitor;

impl<'de> Visitor<'de> for DeepVisitor {
    type Value = DeepValue;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("any valid JSON value")
    }

    fn visit_bool<E>(self, value: bool) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::Bool(value)))
    }

    fn visit_i64<E>(self, value: i64) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::Number(value.into())))
    }

    fn visit_u64<E>(self, value: u64) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::Number(value.into())))
    }

    fn visit_f64<E>(self, value: f64) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(
            Number::from_f64(value).map_or(Value::Null, Value::Number),
        ))
    }

    fn visit_str<E>(self, value: &str) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::String(value.to_owned())))
    }

    fn visit_string<E>(self, value: String) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::String(value)))
    }

    fn visit_none<E>(self) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::Null))
    }

    fn visit_unit<E>(self) -> Result<DeepValue, E> {
        Ok(DeepValue::shallow(Value::Null))
    }

    fn visit_some<D: Deserializer<'de>>(self, deserializer: D) -> Result<DeepValue, D::Error> {
        DeepValue::deserialize(deserializer)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<DeepValue, A::Error> {
        let mut guard = DeepValue::shallow(Value::Array(Vec::new()));
        while let Some(mut item) = seq.next_element::<DeepValue>()? {
            if let Value::Array(items) = &mut guard.value {
                items.push(std::mem::take(&mut item.value));
            }
        }
        Ok(guard)
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<DeepValue, A::Error> {
        let mut guard = DeepValue::shallow(Value::Object(Map::new()));
        while let Some((key, mut child)) = map.next_entry::<String, DeepValue>()? {
            if let Value::Object(entries) = &mut guard.value {
                // A repeated key replaces its value; the old one may be deep, so it frees on the heap.
                if let Some(old) = entries.insert(key, std::mem::take(&mut child.value)) {
                    drop(DeepValue::shallow(old));
                }
            }
        }
        Ok(guard)
    }
}

/// Parses one frame with no serde_json depth limit, growing the stack as the nesting needs. A frame
/// nested past `MAX_FRAME_DEPTH` is refused before any of it is parsed.
pub(super) fn parse_frame(text: &str) -> Result<DeepValue, serde_json::Error> {
    let depth = frame_depth(text);
    if depth > MAX_FRAME_DEPTH {
        return Err(<serde_json::Error as serde::de::Error>::custom(format!(
            "frame nests deeper than {MAX_FRAME_DEPTH} levels"
        )));
    }
    let mut de = serde_json::Deserializer::from_str(text);
    de.disable_recursion_limit();
    let mut value = DeepValue::deserialize(serde_stacker::Deserializer::new(&mut de))?;
    de.end()?;
    value.depth = depth;
    Ok(value)
}

/// The deepest `[`/`{` nesting in `text`, ignoring brackets inside JSON strings. The scan stops as
/// soon as the depth passes `MAX_FRAME_DEPTH`, returning that depth.
fn frame_depth(text: &str) -> usize {
    let (mut depth, mut deepest) = (0usize, 0usize);
    let (mut in_string, mut escaped) = (false, false);
    for &byte in text.as_bytes() {
        if in_string {
            match (escaped, byte) {
                (true, _) => escaped = false,
                (false, b'\\') => escaped = true,
                (false, b'"') => in_string = false,
                _ => {}
            }
            continue;
        }
        match byte {
            b'"' => in_string = true,
            b'[' | b'{' => {
                depth += 1;
                deepest = deepest.max(depth);
                if deepest > MAX_FRAME_DEPTH {
                    return deepest;
                }
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    deepest
}

#[cfg(test)]
#[path = "frame_json.test.rs"]
mod tests;
