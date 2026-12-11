// The developer's own skills and hooks in their omp agent dir, listed for Settings (#2049, FR-314
// to FR-316). Read-only: no function here opens a file for writing, since the dir belongs to the
// developer's own `omp` and Refract only points at it.

use std::path::{Path, PathBuf};

use tokio::io::AsyncReadExt;

use super::commands::MAX_NAME_CHARS;
use super::manifest::Kind;

/// A skill or hook is a page of text; past this the rest of a file is not read.
pub const MAX_FILE_BYTES: u64 = 64 * 1024;
/// Most rows listed in all, so a huge folder cannot flood Settings.
pub const MAX_ITEMS: usize = 200;
/// Listing-only safety cap on a description, separate from the 200-char authoring limit.
pub const MAX_LISTED_DESCRIPTION_CHARS: usize = 1024;

/// One of the developer's own skills or hooks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserItem {
    pub kind: Kind,
    pub name: String,
    pub description: String,
    /// The file the developer opens to edit it.
    pub path: String,
}

/// A regular file only: a link or special file is never opened.
async fn is_regular_file(path: &Path) -> bool {
    tokio::fs::symlink_metadata(path)
        .await
        .is_ok_and(|meta| meta.file_type().is_file())
}

/// The first `MAX_FILE_BYTES` of the file as text; a cut inside a character becomes U+FFFD.
async fn read_head(path: &Path) -> Option<String> {
    let file = tokio::fs::File::open(path).await.ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES)
        .read_to_end(&mut bytes)
        .await
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// `(file stem or folder name, file)` of each entry of `dir` that `file_of` maps to a regular file,
/// by name, at most `limit`. A missing or unreadable `dir` lists nothing.
async fn candidates(
    dir: &Path,
    limit: usize,
    file_of: impl Fn(&Path, &str) -> Option<(String, PathBuf)>,
) -> Vec<(String, PathBuf)> {
    let Ok(mut entries) = tokio::fs::read_dir(dir).await else {
        return Vec::new();
    };
    let mut found = Vec::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if let Some((name, file)) = file_of(&entry.path(), &file_name) {
            if is_regular_file(&file).await {
                found.push((name, file));
            }
        }
    }
    found.sort();
    found.truncate(limit);
    found
}

fn clipped(text: &str, max_chars: usize) -> String {
    text.trim().chars().take(max_chars).collect()
}

/// The description whole when within the cap; otherwise cut at the last whitespace within the first
/// 1,024 characters (or hard at the cap when there is none) and ended with an ellipsis, so the
/// result is at most 1,025 characters including the ellipsis.
fn listed_description(text: &str) -> String {
    let text = text.trim();
    let Some((end, _)) = text.char_indices().nth(MAX_LISTED_DESCRIPTION_CHARS) else {
        return text.to_string();
    };
    let prefix = &text[..end];
    let cut = prefix
        .rfind(char::is_whitespace)
        .map_or(prefix, |at| &prefix[..at]);
    format!("{}…", cut.trim_end())
}

/// The value of `key` in a leading `---` block: one line, or the indented lines of a `>` or `|` block.
fn frontmatter_field(text: &str, key: &str) -> Option<String> {
    let mut lines = text.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    let mut in_key = false;
    for line in lines {
        if line.trim_end() == "---" {
            break;
        }
        if in_key {
            if line.starts_with([' ', '\t']) {
                parts.push(line.trim());
                continue;
            }
            break;
        }
        if let Some(rest) = line.strip_prefix(key).and_then(|r| r.strip_prefix(':')) {
            in_key = true;
            let value = rest.trim();
            if !value.is_empty() && !value.starts_with(['>', '|']) {
                parts.push(value.trim_matches(['"', '\'']));
                break;
            }
        }
    }
    let joined = parts.join(" ");
    (!joined.trim().is_empty()).then_some(joined)
}

/// The first paragraph of the leading `/* */` or `//` comment, after any `#!` line.
fn header_comment(text: &str) -> String {
    let mut lines = text
        .lines()
        .skip_while(|l| l.starts_with("#!") || l.trim().is_empty());
    let Some(first) = lines.next().map(str::trim) else {
        return String::new();
    };
    let cleaned: Vec<String> = if first.starts_with("/*") {
        std::iter::once(first)
            .chain(lines.map(str::trim))
            .scan(false, |closed, line| {
                if *closed {
                    return None;
                }
                *closed = line.contains("*/");
                let body = line
                    .trim_start_matches("/*")
                    .split("*/")
                    .next()
                    .unwrap_or("");
                Some(body.trim_start_matches('*').trim().to_string())
            })
            .collect()
    } else if first.starts_with("//") {
        std::iter::once(first)
            .chain(lines.map(str::trim))
            .take_while(|l| l.starts_with("//"))
            .map(|l| l.trim_start_matches('/').trim().to_string())
            .collect()
    } else {
        Vec::new()
    };
    let paragraph: Vec<String> = cleaned
        .into_iter()
        .skip_while(String::is_empty)
        .take_while(|l| !l.is_empty() && !l.starts_with('@'))
        .collect();
    paragraph.join(" ")
}

async fn skills(agent_dir: &Path, limit: usize) -> Vec<UserItem> {
    let found = candidates(&agent_dir.join("skills"), limit, |dir, name| {
        Some((name.to_string(), dir.join("SKILL.md")))
    })
    .await;
    let mut out = Vec::with_capacity(found.len());
    for (folder, file) in found {
        let text = read_head(&file).await.unwrap_or_default();
        let name = frontmatter_field(&text, "name").unwrap_or(folder);
        out.push(UserItem {
            kind: Kind::Skill,
            name: clipped(&name, MAX_NAME_CHARS),
            description: listed_description(
                &frontmatter_field(&text, "description").unwrap_or_default(),
            ),
            path: file.to_string_lossy().into_owned(),
        });
    }
    out
}

async fn hooks(agent_dir: &Path, limit: usize) -> Vec<UserItem> {
    let found = candidates(&agent_dir.join("hooks"), limit, |path, name| {
        let stem = name.strip_suffix(".js")?;
        Some((stem.to_string(), path.to_path_buf()))
    })
    .await;
    let mut out = Vec::with_capacity(found.len());
    for (name, file) in found {
        let text = read_head(&file).await.unwrap_or_default();
        out.push(UserItem {
            kind: Kind::Hook,
            name: clipped(&name, MAX_NAME_CHARS),
            description: listed_description(&header_comment(&text)),
            path: file.to_string_lossy().into_owned(),
        });
    }
    out
}

/// The skills (`skills/*/SKILL.md`) then the hooks (`hooks/*.js`) under `agent_dir`, each group by
/// name, at most `MAX_ITEMS` in all. A missing folder lists nothing; nothing is ever written.
pub async fn list(agent_dir: &Path) -> Vec<UserItem> {
    let mut out = skills(agent_dir, MAX_ITEMS).await;
    let room = MAX_ITEMS - out.len();
    out.extend(hooks(agent_dir, room).await);
    out
}

/// The developer's own `kind` item called `name`, found by scanning only their folders.
pub async fn find(agent_dir: &Path, kind: Kind, name: &str) -> Option<UserItem> {
    list(agent_dir)
        .await
        .into_iter()
        .find(|item| item.kind == kind && item.name == name)
}

#[cfg(test)]
#[path = "user_items.test.rs"]
mod tests;
