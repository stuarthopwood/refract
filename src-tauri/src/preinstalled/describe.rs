// The one-line text Settings shows for a bundled skill or hook (#2048, FR-313), read from the file
// itself so a new bundle's wording needs no second copy in the table.

use super::manifest::Kind;

/// The value of a one-line `key: value` entry in a leading `---` frontmatter block.
pub fn frontmatter_value<'a>(content: &'a str, key: &str) -> Option<&'a str> {
    let mut lines = content.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    for line in lines {
        if line.trim_end() == "---" {
            return None;
        }
        if let Some(rest) = line.strip_prefix(key).and_then(|r| r.strip_prefix(':')) {
            return Some(rest.trim().trim_matches(['"', '\'']));
        }
    }
    None
}

/// The text of a leading `/* ... */` comment, one space between lines and no `*` gutter. `None`
/// when the file does not open with a block comment or the comment is empty.
pub fn leading_block_comment(content: &str) -> Option<String> {
    let body = content.trim_start().strip_prefix("/*")?;
    let (body, _) = body.split_once("*/")?;
    let text = body
        .lines()
        .map(|line| line.trim().trim_start_matches('*').trim())
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!text.is_empty()).then_some(text)
}

/// A skill's frontmatter `description` or a hook's header comment; empty when the file has none
/// and for a command, whose description is stored by the developer.
pub fn describe(kind: Kind, content: &str) -> String {
    match kind {
        Kind::Skill => frontmatter_value(content, "description").map(str::to_string),
        Kind::Hook => leading_block_comment(content),
        Kind::Command => None,
    }
    .unwrap_or_default()
}

#[cfg(test)]
#[path = "describe.test.rs"]
mod tests;
