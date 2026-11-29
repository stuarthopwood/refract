// Writes the bundled skill and hook files under `<root>/preinstalled/` (#2047, FR-308, FR-309).
// The root is always an argument: no code path here takes the agent dir, so the developer's own
// `omp` is never touched. A file is replaced only when it is still the previous bundle (by hash).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use super::bundled::BundledItem;
use super::manifest::{self, file_hash, Item, Kind, ManifestError};

/// What one `ensure_installed` run did, by item name.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct InstallReport {
    /// Files written: new, restored after deletion, or upgraded from an unedited bundle.
    pub written: Vec<String>,
    /// Files the developer edited and the bundle moved past; left as they are.
    pub kept_edited: Vec<String>,
    /// Items that could not be installed, with the reason.
    pub failed: Vec<String>,
}

/// Longest skill or hook name used as a file name.
const MAX_NAME_CHARS: usize = 64;

fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= MAX_NAME_CHARS
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Where a skill or hook file sits under `<root>/preinstalled/`; `None` for a command or an unsafe
/// name, so a name from the manifest or IPC can never reach outside that folder.
pub fn relative_path(kind: Kind, name: &str) -> Option<PathBuf> {
    if !is_safe_name(name) {
        return None;
    }
    match kind {
        Kind::Skill => Some(Path::new("skills").join(name).join("SKILL.md")),
        Kind::Hook => Some(Path::new("hooks").join(format!("{name}.js"))),
        Kind::Command => None,
    }
}

/// The folder every pre-installed file lives under.
pub fn base_dir(root: &Path) -> PathBuf {
    root.join("preinstalled")
}

/// The absolute file for a skill or hook, `None` as for `relative_path`.
pub fn file_path(root: &Path, kind: Kind, name: &str) -> Option<PathBuf> {
    relative_path(kind, name).map(|rel| base_dir(root).join(rel))
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Temp file in the same folder, then rename, so a crash never leaves half a file in place.
async fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    tokio::fs::create_dir_all(dir).await?;
    let tmp = dir.join(format!(
        ".{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        std::process::id(),
        TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    if let Err(err) = tokio::fs::write(&tmp, bytes).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(err);
    }
    let renamed = tokio::fs::rename(&tmp, path).await;
    if renamed.is_err() {
        let _ = tokio::fs::remove_file(&tmp).await;
    }
    renamed
}

enum Outcome {
    Unchanged,
    Written,
    KeptEdited,
}

/// Decides and applies the upgrade rule for one file against the hash the manifest last held.
async fn install_one(
    path: &Path,
    item: &BundledItem,
    previous_hash: &str,
) -> std::io::Result<Outcome> {
    let fresh = item.content.as_bytes();
    let fresh_hash = file_hash(fresh);
    match tokio::fs::read(path).await {
        Ok(existing) => {
            let existing_hash = file_hash(&existing);
            if existing_hash == fresh_hash {
                Ok(Outcome::Unchanged)
            } else if existing_hash == previous_hash {
                write_atomic(path, fresh).await?;
                Ok(Outcome::Written)
            } else {
                Ok(Outcome::KeptEdited)
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            write_atomic(path, fresh).await?;
            Ok(Outcome::Written)
        }
        Err(err) => Err(err),
    }
}

/// Installs every bundled file and records its bundled hash in the manifest. With an unreadable
/// manifest nothing is installed, as the hashes that tell an edit from an old bundle are lost.
pub async fn ensure_installed(root: &Path, bundled: &[BundledItem]) -> InstallReport {
    let mut report = InstallReport::default();
    let saved = match manifest::load(root).await {
        Ok(saved) => saved,
        Err(err) => {
            report.failed.push(err.to_string());
            return report;
        }
    };
    let mut recorded: Vec<&BundledItem> = Vec::new();
    for item in bundled {
        let Some(path) = file_path(root, item.kind, item.name) else {
            report
                .failed
                .push(format!("{}: not a file name", item.name));
            continue;
        };
        let previous = saved
            .items
            .iter()
            .find(|i| i.kind == item.kind && i.name == item.name)
            .map_or("", |i| i.bundled_hash.as_str());
        match install_one(&path, item, previous).await {
            Ok(Outcome::Unchanged) => recorded.push(item),
            Ok(Outcome::Written) => {
                report.written.push(item.name.to_string());
                recorded.push(item);
            }
            Ok(Outcome::KeptEdited) => {
                report.kept_edited.push(item.name.to_string());
                recorded.push(item);
            }
            Err(err) => report.failed.push(format!("{}: {err}", item.name)),
        }
    }
    let recorded_now = manifest::update(root, |m| {
        for item in &recorded {
            record_hash(&mut m.items, item);
        }
        Ok::<_, ManifestError>(())
    })
    .await;
    if let Err(err) = recorded_now {
        report.failed.push(err.to_string());
    }
    report
}

/// Moves the manifest entry to the bundle's hash, adding it when the manifest has none.
fn record_hash(items: &mut Vec<Item>, bundled: &BundledItem) {
    let fresh = bundled.to_item();
    match items
        .iter_mut()
        .find(|i| i.kind == fresh.kind && i.name == fresh.name)
    {
        Some(existing) => {
            existing.bundled_hash = fresh.bundled_hash;
            existing.path = fresh.path;
        }
        None => items.push(fresh),
    }
}

/// Rewrites a default skill or hook from the bundle, discarding the developer's edit.
pub async fn reset(
    root: &Path,
    kind: Kind,
    name: &str,
    bundled: &[BundledItem],
) -> Result<(), String> {
    let item = bundled
        .iter()
        .find(|b| b.kind == kind && b.name == name)
        .ok_or_else(|| {
            format!("{name} is not a pre-installed item, so there is nothing to reset.")
        })?;
    let path = file_path(root, kind, name).ok_or_else(|| format!("{name} is not a file name."))?;
    write_atomic(&path, item.content.as_bytes())
        .await
        .map_err(|err| format!("{name} could not be restored: {err}"))?;
    manifest::update(root, |m| {
        record_hash(&mut m.items, item);
        Ok::<_, ManifestError>(())
    })
    .await
    .map_err(|err| err.to_string())
}

#[cfg(test)]
#[path = "install.test.rs"]
mod tests;
