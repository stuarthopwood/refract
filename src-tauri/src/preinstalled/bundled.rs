// The pre-installed items that ship with Refract (#2046). Reconciled into the manifest on use.

use super::manifest::{content_hash, Item, Kind, Origin};

const README_DESCRIPTION: &str = "Read the latest handoff and continue";
const README_PROMPT: &str = "Read the latest handoff and continue the work, confirming the current branch and repo state first.";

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
    vec![default_command("readme", README_DESCRIPTION, README_PROMPT)]
}

#[cfg(test)]
#[path = "bundled.test.rs"]
mod tests;
