// Consent before loading a Project's agent configuration (FR-609): a repository the developer did
// not trust can define programs in its own `.git` that git then runs. This is the one place that
// switches them off for Refract's own git calls.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Duration;

use tokio::process::Command;

use super::git::{run_git, run_git_with_stdin, GitRawResult};

/// A Project's trust decision as the git layer reads it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum RepoTrust {
    /// The developer trusted the Project: its hooks (pre-commit, Git LFS) and config apply.
    Trusted,
    /// Hooks, the filesystem monitor and a repository-local ssh command are switched off.
    #[default]
    Untrusted,
}

impl RepoTrust {
    pub fn of(trusted: bool) -> Self {
        if trusted {
            Self::Trusted
        } else {
            Self::Untrusted
        }
    }

    pub fn is_trusted(self) -> bool {
        self == Self::Trusted
    }
}

/// The environment variable outranks `core.sshCommand`, so a hostile `.git/config` cannot name the
/// program ssh runs, and ssh never prompts. A user's own `GIT_SSH_COMMAND` is kept.
const UNTRUSTED_SSH: (&str, &str) = ("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");

/// A Refract-owned folder with no hooks in it, for `core.hooksPath` to point at. Made once; git
/// treats a missing folder as "no hooks", so a failure to create it stays safe.
static EMPTY_HOOKS: LazyLock<PathBuf> = LazyLock::new(|| {
    let dir = crate::data_dir().join("empty-hooks");
    if let Err(err) = std::fs::create_dir_all(&dir) {
        log::warn!("git: could not create the empty hooks folder: {err}");
    }
    dir
});

/// The leading `-c` pairs that make git ignore the repository's own hooks and filesystem monitor;
/// empty when trusted. Best effort: a hostile `.git/config` can still define `filter.*`,
/// `credential.helper` or aliases, so the trust prompt is the real control.
pub(super) fn config_args(trust: RepoTrust) -> Vec<String> {
    if trust.is_trusted() {
        return Vec::new();
    }
    vec![
        "-c".to_string(),
        format!("core.hooksPath={}", EMPTY_HOOKS.to_string_lossy()),
        "-c".to_string(),
        "core.fsmonitor=false".to_string(),
    ]
}

/// Pins ssh for an untrusted Project unless the user's own environment already names one.
pub(super) fn apply_env(command: &mut Command, trust: RepoTrust) {
    if !trust.is_trusted() && std::env::var_os(UNTRUSTED_SSH.0).is_none() {
        command.env(UNTRUSTED_SSH.0, UNTRUSTED_SSH.1);
    }
}

/// Buffered git for a Project whose trust the caller holds: a trusted Project's hooks run, an
/// untrusted one's do not.
pub async fn git_raw_for(
    trust: RepoTrust,
    cwd: &Path,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Option<Duration>,
) -> GitRawResult {
    run_git(trust, cwd, args, envs, timeout).await
}

/// `git_raw_for` with `stdin_data` piped, for `git commit -F -`.
pub async fn git_raw_with_stdin_for(
    trust: RepoTrust,
    cwd: &Path,
    args: &[&str],
    stdin_data: &[u8],
    timeout: Option<Duration>,
) -> GitRawResult {
    run_git_with_stdin(trust, cwd, args, stdin_data, timeout).await
}

#[cfg(test)]
#[path = "repo_trust.test.rs"]
mod tests;
