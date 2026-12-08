// Parsing and freeing of OMP frames. A `get_tree` answer for a long Conversation nests two JSON
// levels per message, far past serde_json's 128-level limit and a 2 MiB thread stack.

use std::fmt;
use std::ops::Deref;

use serde::de::{Deserializer, MapAccess, SeqAccess, Visitor};
use serde::Deserialize;
use serde_json::{Map, Number, Value};

/// The deepest a non-`response` frame may nest; matches serde_json's default limit.
pub(super) const MAX_EVENT_DEPTH: usize = 128;

/// A parsed frame that is freed without recursion, so any exit path can drop it.
pub struct DeepValue(Value);

impl Deref for DeepValue {
    type Target = Value;

    fn deref(&self) -> &Value {
        &self.0
    }
}

impl Drop for DeepValue {
    // Value's own drop recurses once per level; this walks the tree on the heap instead.
    fn drop(&mut self) {
        let mut stack = vec![std::mem::take(&mut self.0)];
        while let Some(value) = stack.pop() {
            match value {
                Value::Array(items) => stack.extend(items),
                Value::Object(map) => stack.extend(map.into_iter().map(|(_, child)| child)),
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
    /// The frame as a plain `Value`; only for one already checked to be shallow.
    pub fn into_inner(mut self) -> Value {
        std::mem::take(&mut self.0)
    }
}

impl<'de> Deserialize<'de> for DeepValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(DeepVisitor)
    }
}

/// Builds a `Value` like serde_json's own visitor, but every container under construction is a
/// `DeepValue`: a syntax error after a deep subtree has parsed would otherwise drop the partly built
/// outer `Vec` or `Map` recursively on a stack that serde_stacker has already unwound.
struct DeepVisitor;

impl<'de> Visitor<'de> for DeepVisitor {
    type Value = DeepValue;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("any valid JSON value")
    }

    fn visit_bool<E>(self, value: bool) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::Bool(value)))
    }

    fn visit_i64<E>(self, value: i64) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::Number(value.into())))
    }

    fn visit_u64<E>(self, value: u64) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::Number(value.into())))
    }

    fn visit_f64<E>(self, value: f64) -> Result<DeepValue, E> {
        Ok(DeepValue(
            Number::from_f64(value).map_or(Value::Null, Value::Number),
        ))
    }

    fn visit_str<E>(self, value: &str) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::String(value.to_owned())))
    }

    fn visit_string<E>(self, value: String) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::String(value)))
    }

    fn visit_none<E>(self) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::Null))
    }

    fn visit_unit<E>(self) -> Result<DeepValue, E> {
        Ok(DeepValue(Value::Null))
    }

    fn visit_some<D: Deserializer<'de>>(self, deserializer: D) -> Result<DeepValue, D::Error> {
        DeepValue::deserialize(deserializer)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<DeepValue, A::Error> {
        let mut guard = DeepValue(Value::Array(Vec::new()));
        while let Some(mut item) = seq.next_element::<DeepValue>()? {
            if let Value::Array(items) = &mut guard.0 {
                items.push(std::mem::take(&mut item.0));
            }
        }
        Ok(guard)
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<DeepValue, A::Error> {
        let mut guard = DeepValue(Value::Object(Map::new()));
        while let Some((key, mut child)) = map.next_entry::<String, DeepValue>()? {
            if let Value::Object(entries) = &mut guard.0 {
                entries.insert(key, std::mem::take(&mut child.0));
            }
        }
        Ok(guard)
    }
}

/// Parses one frame with no depth limit, growing the stack as the nesting needs.
pub(super) fn parse_frame(text: &str) -> Result<DeepValue, serde_json::Error> {
    let mut de = serde_json::Deserializer::from_str(text);
    de.disable_recursion_limit();
    let value = DeepValue::deserialize(serde_stacker::Deserializer::new(&mut de))?;
    de.end()?;
    Ok(value)
}

/// Whether `value` nests containers deeper than `limit`, measured without recursion.
pub(super) fn exceeds_depth(value: &Value, limit: usize) -> bool {
    let mut stack = vec![(value, 0usize)];
    while let Some((value, depth)) = stack.pop() {
        let depth = depth + 1;
        match value {
            Value::Array(items) => {
                if depth > limit {
                    return true;
                }
                stack.extend(items.iter().map(|child| (child, depth)));
            }
            Value::Object(map) => {
                if depth > limit {
                    return true;
                }
                stack.extend(map.values().map(|child| (child, depth)));
            }
            _ => {}
        }
    }
    false
}

#[cfg(test)]
#[path = "frame_json.test.rs"]
mod tests;
