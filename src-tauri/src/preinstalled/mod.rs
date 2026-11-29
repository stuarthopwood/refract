// Pre-installed commands, skills and hooks that ship with Refract (#2046, FR-303 to FR-307).

use std::collections::HashSet;
use std::path::Path;

pub mod bundled;
pub mod commands;
pub mod manifest;

use commands::EffectiveCommand;

/// The commands in the manifest, reconciled with the bundle first. An unreadable manifest yields
/// none, so the menu and `chat.send` carry on without macros and the file is left as found.
pub async fn load_effective(data_dir: &Path, claimed: &HashSet<&str>) -> Vec<EffectiveCommand> {
    match manifest::reconcile_in(data_dir, &bundled::items()).await {
        Ok(manifest) => commands::effective(&manifest, claimed),
        Err(err) => {
            log::warn!("preinstalled: macros are unavailable: {err}");
            Vec::new()
        }
    }
}

#[cfg(test)]
#[path = "mod.test.rs"]
mod tests;
