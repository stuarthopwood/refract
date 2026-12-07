// The short prefix keeps nested git worktree paths under git's Windows path limit.
// Each scratch dir is a `TempDir` held by the test's thread, so it is removed when the test ends
// (pass, fail or panic). libtest runs every test on its own thread; `--test-threads=1` runs them
// on the main thread, where the dirs live until the process exits.
use std::cell::RefCell;
use std::path::{Path, PathBuf};

thread_local! {
    static HELD: RefCell<Vec<tempfile::TempDir>> = const { RefCell::new(Vec::new()) };
}

/// Returns `name` inside a fresh `TempDir` owned by the current thread; the caller creates it.
pub(crate) fn path(name: impl AsRef<Path>) -> PathBuf {
    let dir = tempfile::Builder::new()
        .prefix("rf-")
        .rand_bytes(3)
        .tempdir()
        .expect("create scratch dir");
    let joined = dir.path().join(name);
    HELD.with(|held| held.borrow_mut().push(dir));
    joined
}

/// A directory junction at `link` pointing at `target`; needs no elevation, unlike a symlink.
#[cfg(windows)]
pub(crate) fn make_junction(link: &Path, target: &Path) {
    let made = std::process::Command::new("cmd")
        .arg("/C")
        .arg("mklink")
        .arg("/J")
        .arg(link)
        .arg(target)
        .output()
        .expect("run mklink");
    assert!(made.status.success(), "{made:?}");
}

/// The 8.3 short alias of an existing `p`, or `None` when the volume has 8.3 names disabled
/// (the alias then equals `p`). CI's `%TEMP%` is `RUNNER~1`, so product paths can be short-form.
#[cfg(windows)]
pub(crate) fn short_path(p: &Path) -> Option<PathBuf> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("cmd")
        .arg("/C")
        .raw_arg(format!("for %I in (\"{}\") do @echo %~sI", p.display()))
        .output()
        .ok()?;
    let short = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
    let differs = short.as_os_str().to_string_lossy().to_lowercase()
        != p.as_os_str().to_string_lossy().to_lowercase();
    (out.status.success() && short.exists() && differs).then_some(short)
}

/// Env that keeps every test-spawned git off the developer's global and system config (#1733).
/// `/dev/null` is read as an empty file by Git for Windows too, so no scratch file is needed.
pub(crate) const GIT_ISOLATION_ENV: [(&str, &str); 2] = [
    ("GIT_CONFIG_GLOBAL", "/dev/null"),
    ("GIT_CONFIG_NOSYSTEM", "1"),
];
