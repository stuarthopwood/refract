// Keeps the newest few `<name>.json.corrupt-<millis>` files so repeated corruption cannot fill the data dir.
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const KEEP: usize = 3;
const MARKER: &str = ".corrupt-";

/// `(<name>.json, millis)` for a quarantine file name, `None` for any other shape.
fn parse(name: &str) -> Option<(&str, u128)> {
    let (stem, millis) = name.rsplit_once(MARKER)?;
    let base = stem.strip_suffix(".json")?;
    if base.is_empty() {
        return None;
    }
    if millis.is_empty() || !millis.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((stem, millis.parse().ok()?))
}

/// Deletes all but the newest `KEEP` quarantine files per name among the direct-child files of
/// `dir`; `only` limits it to one `<name>.json`. Returns how many it removed. A link or folder
/// is never looked at, and a failed delete is logged and skipped.
pub(crate) fn prune_in(dir: &Path, only: Option<&str>) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut groups: BTreeMap<String, Vec<(u128, PathBuf)>> = BTreeMap::new();
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some((stem, millis)) = file_name.to_str().and_then(parse) else {
            continue;
        };
        if only.is_some_and(|wanted| wanted != stem) {
            continue;
        }
        // `symlink_metadata` so a link is seen as the link, never as its target.
        if !fs::symlink_metadata(entry.path()).is_ok_and(|meta| meta.file_type().is_file()) {
            continue;
        }
        groups
            .entry(stem.to_owned())
            .or_default()
            .push((millis, entry.path()));
    }
    let mut removed = 0;
    for mut files in groups.into_values() {
        files.sort_by(|a, b| b.cmp(a));
        for (_, path) in files.into_iter().skip(KEEP) {
            match fs::remove_file(&path) {
                Ok(()) => removed += 1,
                Err(err) => log::warn!("store: could not prune {}: {err}", path.display()),
            }
        }
    }
    removed
}

/// Runs right after a quarantine rename, for that file's name only. Never fails the caller.
pub(crate) async fn prune_after_quarantine(file: &Path) {
    let (Some(dir), Some(name)) = (
        file.parent().map(Path::to_path_buf),
        file.file_name().and_then(|n| n.to_str()).map(str::to_owned),
    ) else {
        return;
    };
    if let Err(err) = tokio::task::spawn_blocking(move || prune_in(&dir, Some(&name))).await {
        log::warn!("store: the quarantine prune task failed: {err}");
    }
}

#[cfg(test)]
#[path = "quarantine_prune.test.rs"]
mod tests;
