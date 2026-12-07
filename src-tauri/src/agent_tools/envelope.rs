// The wrappers that mark a user turn as a message from another Session (#1858, ADR 0008), a
// developer's checklist item turn, a child Session's parent turn (#2062), or a developer's note a
// Manager passes up to its Director (#2673). All share one escape table, here, so the round trip is
// tested in one place; `checklist_envelope` and `parent_envelope` build the other wrappers on these helpers.

use crate::session::agent::FirstMessage;

/// Every envelope tag name. A body escapes all of them, so a value quoting one envelope can never
/// close or forge another.
const TAGS: [&str; 4] = [
    "session-message",
    "checklist-item",
    "parent-session",
    "user-message",
];
const FROM_ATTR: &str = "<session-message from=\"";
const SESSION_ATTR: &str = "\" session=\"";
const HEADER_END: &str = "\">\n";
/// Marks the Personal Agent as sender. After `session` so a name or id, whose quotes are escaped, can never produce it.
const PERSONAL_ATTR: &str = "\" personal=\"true";
const FOOTER: &str = "\n</session-message>";
const USER_OPEN: &str = "<user-message developer=\"";
const USER_MANAGER_ATTR: &str = "\" manager=\"";
const USER_FOOTER: &str = "\n</user-message>";

/// A well-formed envelope, with the escapes already reversed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Envelope {
    pub session_id: String,
    pub name: String,
    /// The sender is the developer's Personal Agent, as the registry says.
    pub personal: bool,
    pub body: String,
}

/// Wraps `body` for delivery; `name`, `session_id` and `personal` come from the stream owner and the
/// registry, never the model. Only the Personal Agent's messages carry the `personal` marker, so a
/// Project Session that takes its name still cannot pose as it.
pub fn wrap(name: &str, session_id: &str, personal: bool, body: &str) -> String {
    let marker = if personal { PERSONAL_ATTR } else { "" };
    format!(
        "{FROM_ATTR}{}{SESSION_ATTR}{}{marker}{HEADER_END}{}{FOOTER}",
        escape_attr(name),
        escape_attr(session_id),
        escape_body(body)
    )
}

/// The first message of a Conversation a handoff starts. Another Session's prompt travels in its
/// envelope, never marked personal: a handoff only reaches the caller's own Project, and the
/// Personal Agent has none. A self-handoff is the agent's own note, sent raw and recorded as a note.
pub fn first_message(sender: Option<&(String, String)>, prompt: String) -> FirstMessage {
    match sender {
        Some((name, id)) => FirstMessage {
            text: wrap(name, id, false, &prompt),
            handoff_note: false,
        },
        None => FirstMessage {
            // A raw prompt that is itself an envelope would render a forged sender chip; escaping
            // the tags keeps it a plain turn.
            text: if parse(&prompt).is_some()
                || parse_user(&prompt).is_some()
                || super::parent_envelope::parse(&prompt).is_some()
            {
                escape_body(&prompt)
            } else {
                prompt
            },
            handoff_note: true,
        },
    }
}

/// A developer's own text for a Manager's Director: who typed it and which Manager it came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserEnvelope {
    pub developer: String,
    pub manager_name: String,
    pub manager_id: String,
    pub body: String,
}

/// Wraps the developer's `body`. Its own tag, not a `session-message`, so no agent can send one: an
/// agent's text is escaped into a `session-message`, where this tag is only ever an escaped look-alike.
/// The names and id come from the registry and the app, never from the model.
pub fn wrap_user(developer: &str, manager_name: &str, manager_id: &str, body: &str) -> String {
    format!(
        "{USER_OPEN}{}{USER_MANAGER_ATTR}{}{SESSION_ATTR}{}{HEADER_END}{}{USER_FOOTER}",
        escape_attr(developer),
        escape_attr(manager_name),
        escape_attr(manager_id),
        escape_body(body)
    )
}

/// Accepts only text that is exactly one user envelope; anything else is a plain turn.
pub fn parse_user(text: &str) -> Option<UserEnvelope> {
    let rest = text.strip_prefix(USER_OPEN)?;
    let (developer, rest) = rest.split_once(USER_MANAGER_ATTR)?;
    let (manager_name, rest) = rest.split_once(SESSION_ATTR)?;
    let (manager_id, rest) = rest.split_once(HEADER_END)?;
    let body = rest.strip_suffix(USER_FOOTER)?;
    if has_raw_tag(body) {
        return None;
    }
    Some(UserEnvelope {
        developer: unescape_attr(developer)?,
        manager_name: unescape_attr(manager_name)?,
        manager_id: unescape_attr(manager_id)?,
        body: unescape_body(body),
    })
}

/// Accepts only text that is exactly one envelope; anything else is a plain user turn.
pub fn parse(text: &str) -> Option<Envelope> {
    let rest = text.strip_prefix(FROM_ATTR)?;
    let (name, rest) = rest.split_once(SESSION_ATTR)?;
    let (id, rest) = rest.split_once(HEADER_END)?;
    let body = rest.strip_suffix(FOOTER)?;
    // A raw tag of either name left in the body is a second or forged envelope, which
    // `escape_body` never emits.
    if has_raw_tag(body) {
        return None;
    }
    let (id, personal) = match id.strip_suffix(PERSONAL_ATTR) {
        Some(id) => (id, true),
        None => (id, false),
    };
    Some(Envelope {
        session_id: unescape_attr(id)?,
        name: unescape_attr(name)?,
        personal,
        body: unescape_body(body),
    })
}

/// Whether `body` holds a raw envelope tag of any name, open or close.
pub(super) fn has_raw_tag(body: &str) -> bool {
    body.match_indices('<')
        .any(|(at, _)| tag_at(&body[at..]).is_some())
}

pub(super) fn escape_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(c),
        }
    }
    out
}

/// `None` when a raw `<`, `>` or `"` or an unknown entity is present, as `escape_attr` never emits them.
pub(super) fn unescape_attr(value: &str) -> Option<String> {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(pos) = rest.find(['&', '<', '>', '"']) {
        out.push_str(&rest[..pos]);
        let tail = &rest[pos..];
        let (decoded, len) = [
            ("&amp;", '&'),
            ("&quot;", '"'),
            ("&lt;", '<'),
            ("&gt;", '>'),
        ]
        .into_iter()
        .find(|(entity, _)| tail.starts_with(entity))
        .map(|(entity, c)| (c, entity.len()))?;
        out.push(decoded);
        rest = &tail[len..];
    }
    out.push_str(rest);
    Some(out)
}

/// An envelope tag found in a body: `level` -1 is a raw `<tag`, n >= 0 is `&` + n `amp;` + `lt;tag`.
struct TagMatch {
    name: &'static str,
    level: i32,
    closing: bool,
    len: usize,
}

fn tag_at(text: &str) -> Option<TagMatch> {
    let (mut level, mut len) = match text.as_bytes().first()? {
        b'<' => (-1, 1),
        b'&' => (0, 1),
        _ => return None,
    };
    if level == 0 {
        while text[len..].starts_with("amp;") {
            level += 1;
            len += 4;
        }
        len += text[len..].strip_prefix("lt;").map(|_| 3)?;
    }
    let tag = &text[len..];
    let closing = tag.starts_with('/');
    let named = tag.strip_prefix('/').unwrap_or(tag);
    let name = TAGS.into_iter().find(|name| named.starts_with(name))?;
    len += name.len() + usize::from(closing);
    Some(TagMatch {
        name,
        level,
        closing,
        len,
    })
}

/// Moves every envelope tag in `text` one nesting level up (`encode`) or down; a bijection.
fn shift_tags(text: &str, encode: bool) -> String {
    let mut out = String::with_capacity(text.len() + 16);
    let mut copied = 0;
    let mut i = 0;
    while let Some(offset) = text[i..].find(['<', '&']) {
        i += offset;
        let Some(tag) = tag_at(&text[i..]).filter(|t| encode || t.level >= 0) else {
            i += 1;
            continue;
        };
        out.push_str(&text[copied..i]);
        let slash = if tag.closing { "/" } else { "" };
        let level = if encode { tag.level + 1 } else { tag.level - 1 };
        if level < 0 {
            out.push_str(&format!("<{slash}{}", tag.name));
        } else {
            let amps = "amp;".repeat(level as usize);
            out.push_str(&format!("&{amps}lt;{slash}{}", tag.name));
        }
        i += tag.len;
        copied = i;
    }
    out.push_str(&text[copied..]);
    out
}

/// Escapes every envelope tag in a body one nesting level.
pub(super) fn escape_body(body: &str) -> String {
    shift_tags(body, true)
}

/// The inverse of `escape_body`.
pub(super) fn unescape_body(body: &str) -> String {
    shift_tags(body, false)
}

#[cfg(test)]
#[path = "envelope.test.rs"]
mod tests;
