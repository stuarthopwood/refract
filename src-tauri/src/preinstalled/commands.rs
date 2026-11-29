// Pre-installed commands (macros): validation, the effective list, and the edit operations (#2046,
// FR-304 to FR-307). A macro is a prompt sent as the user's turn when its `/name` is typed.

use std::collections::HashSet;

use super::manifest::{Item, Kind, Manifest, Origin};
use crate::session::agent::NATIVE_RESERVED_COMMANDS;

/// Longest prompt, counted in characters rather than bytes.
pub const MAX_PROMPT_CHARS: usize = 4000;

/// A command as the menu, the send path and Settings see it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EffectiveCommand {
    pub name: String,
    pub description: String,
    pub prompt: String,
    pub enabled: bool,
    /// Differs from the bundle; always false for a user command.
    pub edited: bool,
    pub origin: Origin,
    /// Set when a builtin claims the name, so the command is shown to the developer but never sent.
    pub hidden_reason: Option<String>,
}

impl EffectiveCommand {
    /// Whether the slash menu lists it and a send resolves it.
    pub fn is_offered(&self) -> bool {
        self.enabled && self.hidden_reason.is_none()
    }
}

/// Names a command may not take: Refract's own, and `switch`, which `ipc::chat` handles natively.
fn is_refract_reserved(name: &str) -> bool {
    NATIVE_RESERVED_COMMANDS.contains(&name) || name == "switch"
}

/// Accepts `[a-z][a-z0-9-]*` that no Refract command or reported builtin (`claimed`) uses.
/// With no list reported yet, `claimed` is empty and `effective` hides a clash later.
pub fn validate_name(name: &str, claimed: &HashSet<&str>) -> Result<(), String> {
    let mut chars = name.chars();
    let well_formed = chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !well_formed {
        return Err("A command name starts with a lowercase letter and uses only lowercase letters, digits and hyphens.".to_string());
    }
    if is_refract_reserved(name) {
        return Err(format!(
            "/{name} is a Refract command, so it can't be reused."
        ));
    }
    if claimed.contains(name) {
        return Err(format!(
            "/{name} is a built-in agent command, so it can't be reused."
        ));
    }
    Ok(())
}

/// Non-empty once trimmed, and within `MAX_PROMPT_CHARS` characters.
pub fn validate_prompt(prompt: &str) -> Result<(), String> {
    if prompt.trim().is_empty() {
        return Err("The prompt can't be empty.".to_string());
    }
    if prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(format!(
            "The prompt is longer than {MAX_PROMPT_CHARS} characters."
        ));
    }
    Ok(())
}

/// Every command in the manifest, in manifest order. A name a builtin claims (`claimed`, or one
/// Refract reserves) is hidden: kept and listed for the developer, never offered or sent.
pub fn effective(manifest: &Manifest, claimed: &HashSet<&str>) -> Vec<EffectiveCommand> {
    manifest
        .items
        .iter()
        .filter(|item| item.kind == Kind::Command)
        .map(|item| {
            let taken = is_refract_reserved(&item.name) || claimed.contains(item.name.as_str());
            EffectiveCommand {
                name: item.name.clone(),
                description: item.description.clone(),
                prompt: item.prompt.clone().unwrap_or_default(),
                enabled: item.enabled,
                edited: item.origin == Origin::Default && item.content_hash() != item.bundled_hash,
                origin: item.origin,
                hidden_reason: taken.then(|| {
                    format!(
                        "/{} is now a built-in command, so this one is not offered.",
                        item.name
                    )
                }),
            }
        })
        .collect()
}

/// The prompt, then `rest` after one blank line when there is any.
pub fn compose_prompt(prompt: &str, rest: &str) -> String {
    if rest.trim().is_empty() {
        prompt.to_string()
    } else {
        format!("{prompt}\n\n{rest}")
    }
}

/// The text to send for `/name rest`, or `None` when no offered command has that name.
pub fn resolve_macro(name: &str, rest: &str, effective: &[EffectiveCommand]) -> Option<String> {
    effective
        .iter()
        .find(|c| c.name == name && c.is_offered())
        .map(|c| compose_prompt(&c.prompt, rest))
}

fn command_mut<'a>(manifest: &'a mut Manifest, name: &str) -> Result<&'a mut Item, String> {
    manifest
        .items
        .iter_mut()
        .find(|item| item.kind == Kind::Command && item.name == name)
        .ok_or_else(|| format!("There is no command named /{name}."))
}

/// Edits an existing command's description and prompt, or adds a user command. The name of an
/// existing command is not re-checked, so a default a builtin later claimed can still be edited.
pub fn save_command(
    manifest: &mut Manifest,
    name: &str,
    description: &str,
    prompt: &str,
    claimed: &HashSet<&str>,
) -> Result<(), String> {
    validate_prompt(prompt)?;
    let description = description.trim().to_string();
    if let Ok(item) = command_mut(manifest, name) {
        item.description = description;
        item.prompt = Some(prompt.to_string());
        return Ok(());
    }
    validate_name(name, claimed)?;
    manifest.items.push(Item {
        kind: Kind::Command,
        name: name.to_string(),
        path: None,
        bundled_hash: String::new(),
        enabled: true,
        origin: Origin::User,
        description,
        prompt: Some(prompt.to_string()),
    });
    Ok(())
}

pub fn set_enabled(manifest: &mut Manifest, name: &str, enabled: bool) -> Result<(), String> {
    command_mut(manifest, name)?.enabled = enabled;
    Ok(())
}

/// Restores a default command's bundled description and prompt. A user command has no bundle.
pub fn reset(manifest: &mut Manifest, name: &str, bundled: &[Item]) -> Result<(), String> {
    let item = command_mut(manifest, name)?;
    let fresh = bundled
        .iter()
        .find(|b| b.kind == Kind::Command && b.name == name)
        .filter(|_| item.origin == Origin::Default)
        .ok_or_else(|| {
            format!("/{name} is not a pre-installed command, so there is nothing to reset.")
        })?;
    item.description = fresh.description.clone();
    item.prompt = fresh.prompt.clone();
    item.bundled_hash = fresh.bundled_hash.clone();
    Ok(())
}

/// Deletes a user command. A default is only ever disabled.
pub fn remove(manifest: &mut Manifest, name: &str) -> Result<(), String> {
    if command_mut(manifest, name)?.origin == Origin::Default {
        return Err(format!(
            "/{name} is pre-installed and can't be deleted. Disable it instead."
        ));
    }
    manifest
        .items
        .retain(|item| !(item.kind == Kind::Command && item.name == name));
    Ok(())
}

#[cfg(test)]
#[path = "commands.test.rs"]
mod tests;
