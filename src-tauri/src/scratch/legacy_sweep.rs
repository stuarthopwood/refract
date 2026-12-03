// Removes the folders older builds left directly in the system temp folder. Only the four exact
// prefixes plus the name shape each build wrote, over an hour old; nothing else is ever touched.
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use super::{is_real_dir, SweepReport};

const STALE_AFTER: Duration = Duration::from_secs(60 * 60);
const UUID_LEN: usize = 36;

#[derive(Clone, Copy)]
enum Shape {
    /// A hyphenated v4 uuid.
    Uuid,
    /// `<pid>-<nanos>`.
    PidNanos,
}

const LEGACY: [(&str, Shape); 4] = [
    ("refract-omp-config-", Shape::Uuid),
    ("refract-dep-", Shape::Uuid),
    ("refract-readiness-probe-", Shape::PidNanos),
    ("refract-omp-login-providers-", Shape::PidNanos),
];

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

fn matches_shape(rest: &str, shape: Shape) -> bool {
    match shape {
        Shape::Uuid => rest.len() == UUID_LEN && uuid::Uuid::parse_str(rest).is_ok(),
        Shape::PidNanos => rest
            .split_once('-')
            .is_some_and(|(pid, nanos)| all_digits(pid) && all_digits(nanos)),
    }
}

fn is_legacy_name(name: &str) -> bool {
    LEGACY.iter().any(|(prefix, shape)| {
        name.strip_prefix(prefix)
            .is_some_and(|rest| matches_shape(rest, *shape))
    })
}

/// Runs once per start, off the first-frame path. Never fails the start: problems are logged.
pub async fn sweep_legacy_temp() -> SweepReport {
    let report = tokio::task::spawn_blocking(|| sweep_in(&std::env::temp_dir(), SystemTime::now()))
        .await
        .unwrap_or_else(|err| {
            log::warn!("scratch: the legacy sweep task failed: {err}");
            SweepReport::default()
        });
    log::info!(
        "scratch: legacy sweep removed {}, failed {}",
        report.removed,
        report.failed
    );
    report
}

/// `now` is a seam, so a test never sleeps. `kept` counts only matching folders left in place.
fn sweep_in(temp: &Path, now: SystemTime) -> SweepReport {
    let mut report = SweepReport::default();
    // A relative or bare-root "temp folder" would make the direct children something else entirely.
    if !temp.is_absolute() || temp.file_name().is_none() {
        log::warn!("scratch: legacy sweep refused {}", temp.display());
        return report;
    }
    let Ok(entries) = fs::read_dir(temp) else {
        return report;
    };
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        if !file_name.to_str().is_some_and(is_legacy_name) {
            continue;
        }
        match sweep_entry(&entry, now) {
            Ok(true) => report.removed += 1,
            Ok(false) => report.kept += 1,
            Err(err) => {
                log::warn!(
                    "scratch: legacy sweep failed on {}: {err}",
                    entry.path().display()
                );
                report.failed += 1;
            }
        }
    }
    report
}

fn sweep_entry(entry: &fs::DirEntry, now: SystemTime) -> std::io::Result<bool> {
    // `symlink_metadata` so a link or junction is seen as the link, never as its target.
    let meta = fs::symlink_metadata(entry.path())?;
    if !is_real_dir(&meta) {
        return Ok(false);
    }
    let age = now
        .duration_since(newest_mtime(&entry.path(), &meta)?)
        .unwrap_or(Duration::ZERO);
    if age <= STALE_AFTER {
        return Ok(false);
    }
    fs::remove_dir_all(entry.path())?;
    Ok(true)
}

// An older instance still writing inside the folder bumps a child's mtime, not always the folder's.
fn newest_mtime(path: &Path, meta: &fs::Metadata) -> std::io::Result<SystemTime> {
    let mut newest = meta.modified()?;
    for child in fs::read_dir(path)?.flatten() {
        // `symlink_metadata` so a link child is read as the link itself.
        if let Ok(modified) = fs::symlink_metadata(child.path()).and_then(|m| m.modified()) {
            newest = newest.max(modified);
        }
    }
    Ok(newest)
}

#[cfg(test)]
#[path = "legacy_sweep.test.rs"]
mod tests;
