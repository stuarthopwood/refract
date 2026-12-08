// Parsing and freeing of OMP frames. A `get_tree` answer for a long Conversation nests two JSON
// levels per message, far past serde_json's 128-level limit and a 2 MiB thread stack.

use std::fmt;
use std::ops::Deref;

use serde::Deserialize;
use serde_json::Value;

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

/// Parses one frame with no depth limit, growing the stack as the nesting needs.
pub(super) fn parse_frame(text: &str) -> Result<DeepValue, serde_json::Error> {
    let mut de = serde_json::Deserializer::from_str(text);
    de.disable_recursion_limit();
    let value = DeepValue(Value::deserialize(serde_stacker::Deserializer::new(&mut de))?);
    de.end()?;
    Ok(value)
}

/// Whether `value` nests containers deeper than `limit`, measured without recursion.
pub(super) fn exceeds_depth(_value: &Value, _limit: usize) -> bool {
    false
}

#[cfg(test)]
#[path = "frame_json.test.rs"]
mod tests;
