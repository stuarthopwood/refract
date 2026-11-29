// The pre-installed skills and hooks as Settings shows them (#2047, FR-309, FR-311): the manifest
// entry plus facts read from disk. Toggling changes only the manifest flag, never the file.

use std::path::Path;

use serde_json::Value;

use super::install;
use super::manifest::{file_hash, Item, Kind, Manifest, Origin};

/// One skill or hook row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemView {
    pub kind: Kind,
    pub name: String,
    pub description: String,
    /// The file the developer opens to edit it.
    pub path: String,
    pub enabled: bool,
    /// True when the file differs from the bundle, so Reset has something to restore.
    pub edited: bool,
    pub origin: Origin,
    /// Set when another skill of the same name is also loaded.
    pub clash: Option<String>,
}

const CLASH_TEXT: &str = "A skill with this name is also installed in your own omp folders, so omp shows one of the two under a prefixed name.";

/// The name an omp command list uses for a skill: `skill:<name>`, with the prefix optional here.
fn skill_name(command: &str) -> &str {
    command.strip_prefix("skill:").unwrap_or(command)
}

/// A skill-source command in the agent's own list with this skill's name whose file is not ours.
/// A command without a reported path cannot be told apart from our own copy, so it is not a clash.
pub fn has_clash(name: &str, base: &Path, raw: &[Value]) -> bool {
    raw.iter().any(|command| {
        command.get("source").and_then(Value::as_str) == Some("skill")
            && command
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| skill_name(n) == name)
            && command
                .get("path")
                .and_then(Value::as_str)
                .is_some_and(|p| !Path::new(p).starts_with(base))
    })
}

async fn view(root: &Path, item: &Item, raw: &[Value]) -> Option<ItemView> {
    let file = install::file_path(root, item.kind, &item.name)?;
    let edited = match tokio::fs::read(&file).await {
        Ok(bytes) => file_hash(&bytes) != item.bundled_hash,
        Err(_) => false,
    };
    let clash = (item.kind == Kind::Skill && has_clash(&item.name, &install::base_dir(root), raw))
        .then(|| CLASH_TEXT.to_string());
    Some(ItemView {
        kind: item.kind,
        name: item.name.clone(),
        description: item.description.clone(),
        path: file.to_string_lossy().into_owned(),
        enabled: item.enabled,
        edited,
        origin: item.origin,
        clash,
    })
}

/// Every skill and hook in the manifest, skills first, each group by name. An entry whose name is
/// not a safe file name is left out: it has no file Refract may point at.
pub async fn list(root: &Path, manifest: &Manifest, raw: &[Value]) -> Vec<ItemView> {
    let mut items: Vec<&Item> = manifest
        .items
        .iter()
        .filter(|i| i.kind != Kind::Command)
        .collect();
    items.sort_by(|a, b| (a.kind as u8, &a.name).cmp(&(b.kind as u8, &b.name)));
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        if let Some(row) = view(root, item, raw).await {
            out.push(row);
        }
    }
    out
}

/// Flips the flag of a skill or hook; nothing else changes. Commands have their own channel.
pub fn set_enabled(
    manifest: &mut Manifest,
    kind: Kind,
    name: &str,
    enabled: bool,
) -> Result<(), String> {
    if kind == Kind::Command {
        return Err("Commands are switched with preinstalled.commands.setEnabled.".to_string());
    }
    let item = manifest
        .items
        .iter_mut()
        .find(|i| i.kind == kind && i.name == name)
        .ok_or_else(|| format!("{name} is not a pre-installed item."))?;
    item.enabled = enabled;
    Ok(())
}

/// `"skill"` or `"hook"`; anything else, including `"command"`, is refused.
pub fn parse_kind(text: &str) -> Result<Kind, String> {
    match text {
        "skill" => Ok(Kind::Skill),
        "hook" => Ok(Kind::Hook),
        other => Err(format!("{other} is not a skill or hook.")),
    }
}

#[cfg(test)]
#[path = "items.test.rs"]
mod tests;
