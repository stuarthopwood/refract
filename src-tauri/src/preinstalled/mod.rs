// Pre-installed commands, skills and hooks that ship with Refract (#2046, FR-303 to FR-307).

use std::path::Path;

use serde_json::Value;

pub mod bundled;
pub mod commands;
pub mod describe;
pub mod install;
pub mod items;
pub mod manifest;
pub mod user_items;

use commands::EffectiveCommand;

use crate::session::agent::{builtin_claimed_names, filter_supported_commands};

/// The commands in the manifest, reconciled with the bundle first, with a name any builtin in `raw`
/// (the agent's unfiltered list) holds hidden. An unreadable manifest yields none, so the menu and
/// `chat.send` carry on without macros and the file is left as found.
pub async fn load_effective(data_dir: &Path, raw: &[Value]) -> Vec<EffectiveCommand> {
    match manifest::reconcile_in(data_dir, &bundled::items()).await {
        Ok(manifest) => commands::effective(&manifest, &builtin_claimed_names(raw)),
        Err(err) => {
            log::warn!("preinstalled: macros are unavailable: {err}");
            Vec::new()
        }
    }
}

/// The slash list the menu shows: `raw` filtered with the current pre-installed commands.
pub async fn filtered_commands(data_dir: &Path, raw: &[Value]) -> Vec<Value> {
    let macros = load_effective(data_dir, raw).await;
    filter_supported_commands(raw, &macros)
}

/// The agent's own list, or the last list OMP reported while it has none (a first send after a
/// start, before its report): builtins it will report must claim names before then too.
pub fn live_or_saved(live: Vec<Value>, saved: Option<Vec<Value>>) -> Vec<Value> {
    if live.is_empty() {
        saved.unwrap_or_default()
    } else {
        live
    }
}

/// `live_or_saved` with the saved list read from disk, only when `live` is empty.
pub async fn reported_commands(live: Vec<Value>) -> Vec<Value> {
    if !live.is_empty() {
        return live;
    }
    live_or_saved(live, crate::store::last_commands::load().await)
}

static READY: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();

/// Installs the bundled files under `root`, then reconciles the manifest with the bundle. Install
/// runs first: it needs the hashes the previous bundle left to tell an edit from an old copy. A
/// file that could not be installed is an `Err` the launch turns into a warning, but the manifest
/// is still reconciled so every other item loads.
pub async fn prepare(root: &Path) -> Result<(), String> {
    let report = install::ensure_installed(root, bundled::BUNDLED).await;
    manifest::reconcile_in(root, &bundled::items())
        .await
        .map_err(|err| err.to_string())?;
    match report.failed.first() {
        Some(first) => Err(format!(
            "{first} ({} of {} could not be installed)",
            report.failed.len(),
            bundled::BUNDLED.len()
        )),
        None => Ok(()),
    }
}

/// `prepare` against the data folder, once per process, so the files exist before the first launch
/// reads them. A failure is not remembered: the next launch tries again.
pub async fn ensure_ready() -> Result<(), String> {
    ready_once(&READY, &crate::data_dir()).await
}

/// Split from `ensure_ready` so a test can use its own cell and folder.
async fn ready_once(cell: &tokio::sync::OnceCell<()>, root: &Path) -> Result<(), String> {
    cell.get_or_try_init(|| prepare(root)).await.map(|_| ())
}

#[cfg(test)]
#[path = "mod.test.rs"]
mod tests;

#[cfg(test)]
#[path = "upgrade.test.rs"]
mod upgrade_tests;
