// Reads the message tree of a stored Conversation straight from its OMP session JSONL (`omp://session.md`),
// so a Conversation the live agent has not loaded can still be shown. Read-only; no agent is involved.
//
// The tree is kept as flat nodes linked by index, never as OMP's nested `get_tree` value: a long chain would
// nest two JSON levels per entry and overflow the stack on drop or serialisation.

use std::collections::HashMap;
use std::path::Path;

use serde_json::{json, Value};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, BufReader};

use super::agent::tree_projection::{message_entry, preview_of, role_of};
use crate::fs::resolve::canonicalize_root;

/// Largest Conversation file the tree reads. Memory stays small because only a preview of each message is kept.
pub(crate) const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
/// A single line above this is skipped like a malformed one, instead of being buffered whole.
const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;
const MAX_LINES: usize = 250_000;

struct MessageFields {
    role: String,
    text: String,
    timestamp: Option<String>,
}

/// True when `file` is a regular file, not a link, whose real path is under the real `session_dir`. Checked
/// before any read, so a link planted in the folder cannot point the reader at another file.
pub(crate) async fn is_contained_regular_file(session_dir: &Path, file: &Path) -> bool {
    let Ok(root) = canonicalize_root(session_dir).await else {
        return false;
    };
    let Ok(meta) = tokio::fs::symlink_metadata(file).await else {
        return false;
    };
    if !meta.file_type().is_file() {
        return false;
    }
    tokio::fs::canonicalize(file)
        .await
        .is_ok_and(|real| dunce::simplified(&real).starts_with(&root))
}

struct Node {
    id: String,
    parent_id: Option<String>,
    /// `None` for every entry that is not a message; those only keep the chain intact.
    message: Option<MessageFields>,
    label: Option<String>,
    children: Vec<usize>,
}

#[derive(Default)]
struct Collected {
    nodes: Vec<Node>,
    index: HashMap<String, usize>,
    /// `(targetId, label)` in file order; the last write for a target wins and an empty label clears it.
    labels: Vec<(String, Option<String>)>,
}

impl Collected {
    fn add_line(&mut self, line: &[u8]) {
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        let Some(kind) = value.get("type").and_then(Value::as_str) else {
            return;
        };
        // The header and the title slot describe the file, not a point in the tree.
        if matches!(kind, "session" | "title") {
            return;
        }
        let Some(id) = value.get("id").and_then(Value::as_str) else {
            return;
        };
        if self.index.contains_key(id) {
            return;
        }
        let string_field = |key: &str| value.get(key).and_then(Value::as_str);
        if kind == "label" {
            if let Some(target) = string_field("targetId") {
                let label = string_field("label").filter(|l| !l.is_empty());
                self.labels
                    .push((target.to_string(), label.map(str::to_string)));
            }
        }
        let message = (kind == "message").then(|| MessageFields {
            role: role_of(&value).to_string(),
            text: preview_of(&value),
            timestamp: string_field("timestamp").map(str::to_string),
        });
        self.index.insert(id.to_string(), self.nodes.len());
        self.nodes.push(Node {
            id: id.to_string(),
            parent_id: string_field("parentId").map(str::to_string),
            message,
            label: None,
            children: Vec::new(),
        });
    }

    /// Links children in file order (oldest to newest), applies labels, then walks depth-first with an explicit
    /// stack. The result is `project_tree`'s output for the same Conversation.
    fn into_projection(mut self) -> Value {
        for (target, label) in self.labels.drain(..) {
            if let Some(&at) = self.index.get(&target) {
                self.nodes[at].label = label;
            }
        }
        let parents: Vec<Option<usize>> = self
            .nodes
            .iter()
            .enumerate()
            .map(|(at, node)| {
                let parent = node.parent_id.as_deref().and_then(|p| self.index.get(p));
                parent.copied().filter(|&p| p != at)
            })
            .collect();
        let mut roots = Vec::new();
        for (at, parent) in parents.into_iter().enumerate() {
            match parent {
                Some(parent) => self.nodes[parent].children.push(at),
                // A dangling parent still shows its subtree rather than dropping it.
                None => roots.push(at),
            }
        }

        let nodes = &self.nodes;
        let mut entries: Vec<Value> = Vec::new();
        let mut nearest_kept: Vec<Option<usize>> = vec![None; nodes.len()];
        let mut stack: Vec<(usize, Option<usize>)> =
            roots.iter().rev().map(|&r| (r, None)).collect();
        while let Some((at, kept_parent)) = stack.pop() {
            let node = &nodes[at];
            let kept = match &node.message {
                Some(message) => {
                    entries.push(message_entry(
                        &node.id,
                        kept_parent.map(|p| nodes[p].id.as_str()),
                        &message.role,
                        message.text.clone(),
                        message.timestamp.as_deref(),
                        node.label.as_deref(),
                    ));
                    Some(at)
                }
                None => kept_parent,
            };
            nearest_kept[at] = kept;
            stack.extend(node.children.iter().rev().map(|&child| (child, kept)));
        }
        // The leaf is the last physical entry; the message at or above it is what the tree highlights.
        let leaf = nodes
            .len()
            .checked_sub(1)
            .and_then(|last| nearest_kept[last])
            .map(|at| nodes[at].id.as_str());
        json!({ "leafId": leaf, "entries": entries })
    }
}

fn too_large(limit: impl std::fmt::Display) -> String {
    format!("This Conversation is too large to show as a tree (limit: {limit}).")
}

fn read_failed(err: std::io::Error) -> String {
    format!("Could not read the Conversation file: {err}")
}

/// Drops the rest of an over-long line without buffering it.
async fn skip_line<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    total: &mut u64,
) -> std::io::Result<()> {
    loop {
        let chunk = reader.fill_buf().await?;
        if chunk.is_empty() {
            return Ok(());
        }
        let (consumed, done) = match chunk.iter().position(|&b| b == b'\n') {
            Some(newline) => (newline + 1, true),
            None => (chunk.len(), false),
        };
        *total += consumed as u64;
        reader.consume(consumed);
        if done || *total > MAX_FILE_BYTES {
            return Ok(());
        }
    }
}

/// The Conversation tree of the JSONL at `path` in the `{ leafId, entries }` shape of `conversations.tree`.
/// Blank, malformed and half-written lines are skipped. An error is a message fit to show the developer.
pub(crate) async fn tree_of_file(path: &Path) -> Result<Value, String> {
    let file = tokio::fs::File::open(path).await.map_err(read_failed)?;
    let size = file.metadata().await.map_err(read_failed)?.len();
    if size > MAX_FILE_BYTES {
        return Err(too_large(format_args!("{} MiB", MAX_FILE_BYTES >> 20)));
    }
    // Bounded again while reading, so a file that grows mid-read cannot get past the cap.
    let mut reader = BufReader::new(file.take(MAX_FILE_BYTES + 1));
    let mut collected = Collected::default();
    let mut buf: Vec<u8> = Vec::new();
    let (mut total, mut lines) = (0u64, 0usize);
    loop {
        buf.clear();
        let read = (&mut reader)
            .take(MAX_LINE_BYTES as u64 + 1)
            .read_until(b'\n', &mut buf)
            .await
            .map_err(read_failed)?;
        if read == 0 {
            break;
        }
        total += read as u64;
        lines += 1;
        if lines > MAX_LINES {
            return Err(too_large(format_args!("{MAX_LINES} lines")));
        }
        if buf.len() > MAX_LINE_BYTES && buf.last() != Some(&b'\n') {
            skip_line(&mut reader, &mut total)
                .await
                .map_err(read_failed)?;
        } else {
            collected.add_line(buf.trim_ascii());
        }
        if total > MAX_FILE_BYTES {
            return Err(too_large(format_args!("{} MiB", MAX_FILE_BYTES >> 20)));
        }
    }
    Ok(collected.into_projection())
}

#[cfg(test)]
#[path = "conversation_tree.test.rs"]
mod tests;
