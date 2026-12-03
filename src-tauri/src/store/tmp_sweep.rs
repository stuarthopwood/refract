// Startup sweep of the data dir: crash-leftover atomic-write temp files and surplus quarantine files.
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use super::quarantine_prune;

const STALE_AFTER: Duration = Duration::from_secs(60 * 60);

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// The shape `atomic_json::write_json_file` writes: `<name>.json.<pid>.<n>.tmp`.
fn is_tmp_name(name: &str) -> bool {
    let Some(rest) = name.strip_suffix(".tmp") else {
        return false;
    };
    let Some((rest, n)) = rest.rsplit_once('.') else {
        return false;
    };
    let Some((stem, pid)) = rest.rsplit_once('.') else {
        return false;
    };
    all_digits(n)
        && all_digits(pid)
        && stem
            .strip_suffix(".json")
            .is_some_and(|base| !base.is_empty())
}

/// Removes the direct-child temp files of `dir` last modified over an hour before `now`; `now` is a
/// seam so a test never sleeps. Returns how many it removed.
pub(crate) fn sweep_tmp_in(dir: &Path, now: SystemTime) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        if !file_name.to_str().is_some_and(is_tmp_name) {
            continue;
        }
        let path = entry.path();
        // `symlink_metadata` so a link is seen as the link, never as its target.
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        let old = meta
            .modified()
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > STALE_AFTER);
        if !meta.file_type().is_file() || !old {
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => removed += 1,
            Err(err) => log::warn!("store: could not remove {}: {err}", path.display()),
        }
    }
    removed
}

/// The whole startup hygiene sweep (data dir files, then legacy temp folders) as one call; each
/// part logs its own errors, so one failing never stops the other.
pub async fn sweep_startup(dir: &Path) {
    sweep_data_dir(dir.to_path_buf()).await;
    crate::scratch::sweep_legacy_temp().await;
}

/// Runs once per start, off the first-frame path. Never fails the start: problems are logged.
pub async fn sweep_data_dir(dir: std::path::PathBuf) {
    let swept = tokio::task::spawn_blocking(move || {
        (
            sweep_tmp_in(&dir, SystemTime::now()),
            quarantine_prune::prune_in(&dir, None),
        )
    })
    .await;
    match swept {
        Ok((tmp, quarantine)) => {
            log::info!("store: sweep removed {tmp} temp and {quarantine} quarantine files");
        }
        Err(err) => log::warn!("store: the sweep task failed: {err}"),
    }
}

#[cfg(test)]
#[path = "tmp_sweep.test.rs"]
mod tests;
