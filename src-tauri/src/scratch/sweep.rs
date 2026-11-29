// Removes what a crashed or killed run left under the scratch root. Only an old folder whose owning
// process is gone goes, so a live second instance's scratch is never touched.
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use super::{is_real_dir, parse_name, root, ROOT_NAME};
use crate::git::worktree_holders::is_pid_alive;

const STALE_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub removed: usize,
    pub kept: usize,
    pub failed: usize,
}

#[derive(Debug, PartialEq, Eq)]
enum Decision {
    Remove,
    Keep,
}

/// Remove only when the name parses, the folder is over 24 hours old and its owner is not running.
fn decide(name: &str, age: Duration, is_alive: &dyn Fn(u32) -> bool) -> Decision {
    match parse_name(name) {
        Some(parsed) if age > STALE_AFTER && !is_alive(parsed.pid) => Decision::Remove,
        _ => Decision::Keep,
    }
}

/// Runs once per start, off the first-frame path. Never fails the start: problems are logged.
pub async fn sweep_stale() -> SweepReport {
    // Without a liveness check on this platform every owner would look dead.
    if !cfg!(windows) {
        return SweepReport::default();
    }
    let report =
        tokio::task::spawn_blocking(|| sweep_in(&root(), SystemTime::now(), &is_pid_alive))
            .await
            .unwrap_or_else(|err| {
                log::warn!("scratch: the sweep task failed: {err}");
                SweepReport::default()
            });
    log::info!(
        "scratch: sweep removed {}, kept {}, failed {}",
        report.removed,
        report.kept,
        report.failed
    );
    report
}

/// `now` and `is_alive` are seams, so a test never sleeps or depends on a real process.
fn sweep_in(root: &Path, now: SystemTime, is_alive: &dyn Fn(u32) -> bool) -> SweepReport {
    let mut report = SweepReport::default();
    if !is_literal_root(root) {
        log::warn!("scratch: sweep refused {}", root.display());
        return report;
    }
    // A missing root is the normal case (nothing ever made scratch); a link is refused outright.
    match fs::symlink_metadata(root) {
        Ok(meta) if is_real_dir(&meta) => {}
        Ok(_) => {
            log::warn!(
                "scratch: sweep refused {}: not a real folder",
                root.display()
            );
            return report;
        }
        Err(_) => return report,
    }
    let Ok(entries) = fs::read_dir(root) else {
        return report;
    };
    for entry in entries {
        let Ok(entry) = entry else {
            report.failed += 1;
            continue;
        };
        match sweep_entry(&entry, now, is_alive) {
            Ok(true) => report.removed += 1,
            Ok(false) => report.kept += 1,
            Err(err) => {
                log::warn!("scratch: sweep failed on {}: {err}", entry.path().display());
                report.failed += 1;
            }
        }
    }
    report
}

/// The literal `refract-scratch` folder inside an absolute temp folder, never a bare temp folder.
fn is_literal_root(root: &Path) -> bool {
    root.is_absolute()
        && root.file_name().is_some_and(|name| name == ROOT_NAME)
        && root
            .parent()
            .is_some_and(|parent| parent.file_name().is_some())
}

fn sweep_entry(
    entry: &fs::DirEntry,
    now: SystemTime,
    is_alive: &dyn Fn(u32) -> bool,
) -> std::io::Result<bool> {
    // `symlink_metadata` so a link or junction is seen as the link, never as its target.
    let meta = fs::symlink_metadata(entry.path())?;
    if !is_real_dir(&meta) {
        return Ok(false);
    }
    let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
        return Ok(false);
    };
    let age = now
        .duration_since(meta.modified()?)
        .unwrap_or(Duration::ZERO);
    if decide(&name, age, is_alive) == Decision::Keep {
        return Ok(false);
    }
    fs::remove_dir_all(entry.path())?;
    Ok(true)
}

#[cfg(test)]
#[path = "sweep.test.rs"]
mod tests;
