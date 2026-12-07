// Closed-list repair of a `refract_*` call's arguments (#2053, FR-021): only slips whose intent is
// unambiguous are fixed, so a repaired call never means something the model did not say.

use serde_json::{Number, Value};

/// Starts the extra result part that tells the model what was fixed. Shared with usage ingest,
/// which flags a result carrying it (FR-022, FR-025).
pub const REPAIR_NOTICE_PREFIX: &str = "refract-repaired:";
pub const MAX_FIXES: usize = 8;
/// A larger JSON string is left alone: parsing it would cost more than the call is worth.
pub const MAX_JSON_STRING_BYTES: usize = 64 * 1024;
const MAX_DEPTH: usize = 8;
const LOG_SCALAR_CHARS: usize = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    JsonString,
    BooleanString,
    NumberString,
    EnumMember,
}

impl Rule {
    pub fn label(self) -> &'static str {
        match self {
            Rule::JsonString => "json-string-parsed",
            Rule::BooleanString => "boolean-string",
            Rule::NumberString => "number-string",
            Rule::EnumMember => "enum-member",
        }
    }
}

/// One applied fix. `before` and `after` are display text, already truncated, and for a parsed
/// JSON string carry only its size, so a log line never holds the model's prose.
#[derive(Debug, Clone, PartialEq)]
pub struct Repair {
    pub path: String,
    pub rule: Rule,
    pub before: String,
    pub after: String,
}

#[derive(Default)]
struct Walk {
    fixes: Vec<Repair>,
    overflow: bool,
}

/// `args` repaired against `schema`, or `None` when nothing needed fixing or more than
/// `MAX_FIXES` fixes would be needed (the caller then keeps the original error).
pub fn repair(schema: &Value, args: &Value) -> Option<(Value, Vec<Repair>)> {
    repair_at(schema, args, "arguments")
}

/// `repair` with the path prefix a nested value is reported under.
pub fn repair_at(schema: &Value, value: &Value, at: &str) -> Option<(Value, Vec<Repair>)> {
    let mut fixed = value.clone();
    let mut walk = Walk::default();
    visit(schema, &mut fixed, at, 0, &mut walk);
    if walk.overflow || walk.fixes.is_empty() {
        return None;
    }
    Some((fixed, walk.fixes))
}

fn visit(schema: &Value, value: &mut Value, path: &str, depth: usize, walk: &mut Walk) {
    if depth > MAX_DEPTH || walk.overflow {
        return;
    }
    if let Value::String(text) = value {
        if let Some((fixed, rule)) = coerce(schema, text) {
            if walk.fixes.len() == MAX_FIXES {
                walk.overflow = true;
                return;
            }
            walk.fixes.push(Repair {
                path: path.to_string(),
                rule,
                before: describe_before(rule, text),
                after: describe_after(rule, &fixed),
            });
            *value = fixed;
        }
    }
    match value {
        Value::Object(map) => {
            let Some(properties) = schema.get("properties").and_then(Value::as_object) else {
                return;
            };
            for (key, child) in map.iter_mut() {
                // Unknown keys are the model's invention; they stay and fail validation.
                if let Some(child_schema) = properties.get(key) {
                    visit(
                        child_schema,
                        child,
                        &format!("{path}.{key}"),
                        depth + 1,
                        walk,
                    );
                }
            }
        }
        Value::Array(items) => {
            if let Some(item_schema) = schema.get("items") {
                for (index, child) in items.iter_mut().enumerate() {
                    visit(
                        item_schema,
                        child,
                        &format!("{path}[{index}]"),
                        depth + 1,
                        walk,
                    );
                }
            }
        }
        _ => {}
    }
}

fn coerce(schema: &Value, text: &str) -> Option<(Value, Rule)> {
    match schema.get("type").and_then(Value::as_str) {
        Some(kind @ ("object" | "array")) => parse_json(text, kind),
        Some("boolean") => match text {
            "true" => Some((Value::Bool(true), Rule::BooleanString)),
            "false" => Some((Value::Bool(false), Rule::BooleanString)),
            _ => None,
        },
        Some("integer") => canonical_integer(text),
        Some("number") => canonical_number(text),
        Some("string") | None => enum_member(schema, text),
        Some(_) => None,
    }
}

/// The parsed value only when it is the declared type, so `"[1]"` never becomes an object.
fn parse_json(text: &str, kind: &str) -> Option<(Value, Rule)> {
    if text.len() > MAX_JSON_STRING_BYTES {
        return None;
    }
    let parsed: Value = serde_json::from_str(text).ok()?;
    let right_type = match kind {
        "object" => parsed.is_object(),
        _ => parsed.is_array(),
    };
    right_type.then_some((parsed, Rule::JsonString))
}

/// Digits with no leading zero (a lone `0` is fine).
fn canonical_digits(digits: &str) -> bool {
    !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && (digits.len() == 1 || !digits.starts_with('0'))
}

fn canonical_integer(text: &str) -> Option<(Value, Rule)> {
    if text == "-0" || !canonical_digits(text.strip_prefix('-').unwrap_or(text)) {
        return None;
    }
    let value = text
        .parse::<i64>()
        .map(Value::from)
        .or_else(|_| text.parse::<u64>().map(Value::from))
        .ok()?;
    Some((value, Rule::NumberString))
}

fn canonical_number(text: &str) -> Option<(Value, Rule)> {
    let Some((whole, fraction)) = text.split_once('.') else {
        return canonical_integer(text);
    };
    let digits_only = !fraction.is_empty() && fraction.bytes().all(|b| b.is_ascii_digit());
    if !digits_only || !canonical_digits(whole.strip_prefix('-').unwrap_or(whole)) {
        return None;
    }
    let parsed = text.parse::<f64>().ok()?;
    // JSON has no `-0` that survives a round trip as the model wrote it; same stance as `-0` above.
    if parsed == 0.0 && parsed.is_sign_negative() {
        return None;
    }
    Some((Value::Number(Number::from_f64(parsed)?), Rule::NumberString))
}

fn normalise(text: &str) -> String {
    text.trim().to_lowercase().replace('-', "_")
}

/// The one enum member that differs from `text` only by case, surrounding whitespace or `-`
/// versus `_`; two candidates is a guess, so none.
fn enum_member(schema: &Value, text: &str) -> Option<(Value, Rule)> {
    let members = schema.get("enum")?.as_array()?;
    if members.iter().any(|m| m.as_str() == Some(text)) {
        return None;
    }
    let wanted = normalise(text);
    if wanted.is_empty() {
        return None;
    }
    let mut hits = members
        .iter()
        .filter_map(Value::as_str)
        .filter(|m| normalise(m) == wanted);
    let only = hits.next()?;
    if hits.next().is_some() {
        return None;
    }
    Some((Value::String(only.to_string()), Rule::EnumMember))
}

fn truncate(text: &str) -> String {
    match text.char_indices().nth(LOG_SCALAR_CHARS) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

fn describe_before(rule: Rule, text: &str) -> String {
    match rule {
        Rule::JsonString => format!("string of {} bytes", text.len()),
        _ => truncate(text),
    }
}

fn describe_after(rule: Rule, fixed: &Value) -> String {
    match (rule, fixed) {
        (Rule::JsonString, Value::Array(_)) => "array".to_string(),
        (Rule::JsonString, _) => "object".to_string(),
        _ => truncate(&fixed.to_string()),
    }
}

/// The notice text for the model: one `refract-repaired:` line per fix.
pub fn notice(fixes: &[Repair]) -> Option<String> {
    if fixes.is_empty() {
        return None;
    }
    let lines: Vec<String> = fixes
        .iter()
        .map(|fix| format!("{REPAIR_NOTICE_PREFIX} {}: {}", fix.path, fix.rule.label()))
        .collect();
    Some(lines.join("\n"))
}

/// A success frame plus the notice as its own text part; an error frame is returned as it is.
pub fn with_repair_notice(mut frame: Value, notice: Option<&str>) -> Value {
    let Some(text) = notice else {
        return frame;
    };
    if frame.get("isError").is_some() {
        return frame;
    }
    if let Some(parts) = frame["result"]["content"].as_array_mut() {
        parts.push(serde_json::json!({ "type": "text", "text": text }));
    }
    frame
}

/// One log line per fix. `before` is the model's own text, so control characters are escaped to
/// stop it forging log lines.
fn log_line(tool: &str, fix: &Repair) -> String {
    format!(
        "agent tools: repaired {tool} {} ({}): {} -> {}",
        fix.path,
        fix.rule.label(),
        fix.before.escape_debug(),
        fix.after
    )
}

pub fn log_fixes(tool: &str, fixes: &[Repair]) {
    for fix in fixes {
        log::info!("{}", log_line(tool, fix));
    }
}

#[cfg(test)]
#[path = "repair.test.rs"]
mod tests;
