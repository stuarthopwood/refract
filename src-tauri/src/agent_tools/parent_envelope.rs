// The `<parent-session>` turn a child Session starts with (#2062, spec 001 FR-392). It carries the
// parent's id and the tool to report back with; the parent's name is looked up for the chip, so it
// is not in the model's text. It shares the escape table and the one-envelope rule with `envelope`,
// so a body quoting any envelope tag can never close or forge another.

use super::envelope::{escape_attr, escape_body, has_raw_tag, unescape_attr, unescape_body};
use crate::omp::transcript::file_attachment_markers::HIDDEN_INSTRUCTION_OPEN;

const OPEN: &str = "<parent-session id=\"";
/// The tool the child reports back with; fixed text, never taken from the model.
const REPORT_WITH: &str = "refract_send_session_message";
const REPORT_ATTR: &str = "\" report-with=\"";
const HEADER_END: &str = "\">\n";
const FOOTER: &str = "\n</parent-session>";

/// A well-formed child first turn, with the escapes already reversed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParentEnvelope {
    pub session_id: String,
    pub body: String,
}

/// Wraps the child's `prompt`; `parent_id` comes from the registry, never the model.
pub fn wrap(parent_id: &str, prompt: &str) -> String {
    format!(
        "{OPEN}{}{REPORT_ATTR}{REPORT_WITH}{HEADER_END}{}{FOOTER}",
        escape_attr(parent_id),
        escape_body(prompt)
    )
}

/// Accepts only text that is exactly one envelope, optionally followed by the hidden instruction a
/// Manager's first turn carries; anything else is a plain user turn. A marker inside the body cuts the
/// footer off, so it cannot pass.
pub fn parse(text: &str) -> Option<ParentEnvelope> {
    let text = text.split(HIDDEN_INSTRUCTION_OPEN).next().unwrap_or(text);
    let rest = text.strip_prefix(OPEN)?;
    let (session_id, rest) = rest.split_once(REPORT_ATTR)?;
    let rest = rest.strip_prefix(REPORT_WITH)?.strip_prefix(HEADER_END)?;
    let body = rest.strip_suffix(FOOTER)?;
    if has_raw_tag(body) {
        return None;
    }
    Some(ParentEnvelope {
        session_id: unescape_attr(session_id)?,
        body: unescape_body(body),
    })
}

#[cfg(test)]
#[path = "parent_envelope.test.rs"]
mod tests;
