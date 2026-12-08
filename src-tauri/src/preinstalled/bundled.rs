// The pre-installed items that ship with Refract (#2046, #2047). Reconciled into the manifest on use.

use super::describe::describe;
use super::manifest::{content_hash, file_hash, Item, Kind, Origin};

const README_DESCRIPTION: &str = "Read the latest handoff and continue";
const README_PROMPT: &str = "Read the latest handoff and continue the work, confirming the current branch and repo state first.";

/// A skill or hook file that ships with Refract and is written under the data folder.
#[derive(Debug, Clone, Copy)]
pub struct BundledItem {
    pub kind: Kind,
    pub name: &'static str,
    pub content: &'static str,
}

/// Every bundled skill and hook; the installer copies each to `<data_dir>/preinstalled/`.
pub const BUNDLED: &[BundledItem] = &[
    BundledItem {
        kind: Kind::Skill,
        name: "refract-handoff",
        content: include_str!("../../resources/preinstalled/skills/refract-handoff/SKILL.md"),
    },
    BundledItem {
        kind: Kind::Hook,
        name: "refract-safe-delete",
        // The hook must install as one import-free file; the split keeps each source under the 600-line cap.
        content: concat!(
            include_str!("../../resources/preinstalled/hooks/refract-safe-delete.js"),
            "\n",
            include_str!("../../resources/preinstalled/hooks/refract-safe-delete-git.js")
        ),
    },
];

impl BundledItem {
    /// The manifest entry for this file, in step with the bundled content.
    pub fn to_item(&self) -> Item {
        Item {
            kind: self.kind,
            name: self.name.to_string(),
            path: super::install::relative_path(self.kind, self.name)
                .map(|p| p.to_string_lossy().replace('\\', "/")),
            bundled_hash: file_hash(self.content.as_bytes()),
            enabled: true,
            origin: Origin::Default,
            description: describe(self.kind, self.content),
            prompt: None,
        }
    }
}

fn default_command(name: &str, description: &str, prompt: &str) -> Item {
    Item {
        kind: Kind::Command,
        name: name.to_string(),
        path: None,
        bundled_hash: content_hash(description, prompt),
        enabled: true,
        origin: Origin::Default,
        description: description.to_string(),
        prompt: Some(prompt.to_string()),
    }
}

/// Every bundled item, each carrying the hash of its bundled content.
pub fn items() -> Vec<Item> {
    let mut all = vec![default_command("readme", README_DESCRIPTION, README_PROMPT)];
    all.extend(BUNDLED.iter().map(BundledItem::to_item));
    all
}

#[cfg(test)]
#[path = "bundled.test.rs"]
mod tests;
