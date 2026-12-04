// Consent before loading a Project's agent configuration (FR-609): a repository the developer did
// not trust can define programs in its own `.git` that git then runs. This is the one place that
// switches them off for Refract's own git calls.

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::git::{git_raw_env, GitRawResult};

/// A Project's trust decision as the git layer reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RepoTrust {
    /// The developer trusted the Project: its hooks (pre-commit, Git LFS) and config apply.
    Trusted,
    /// Hooks, the filesystem monitor and a repository-local ssh command are switched off.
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
/// program ssh runs, and ssh never prompts.
const UNTRUSTED_SSH: (&str, &str) = ("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");

/// A Refract-owned folder with no hooks in it, for `core.hooksPath` to point at.
fn empty_hooks_dir() -> PathBuf {
    crate::data_dir().join("empty-hooks")
}

/// The `-c` pairs that make git ignore the repository's own hooks and filesystem monitor. Best
/// effort: a hostile `.git/config` can still define `filter.*`, `credential.helper` or aliases,
/// so the trust prompt is the real control.
fn untrusted_config(hooks: &Path) -> Vec<String> {
    vec![
        "-c".to_string(),
        format!("core.hooksPath={}", hooks.to_string_lossy()),
        "-c".to_string(),
        "core.fsmonitor=false".to_string(),
    ]
}

/// `git_raw_env`, hardened when the Project is untrusted. Trusted runs are byte-identical to
/// `git_raw_env`.
pub async fn git_raw_for(
    trust: RepoTrust,
    cwd: &Path,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Option<Duration>,
) -> GitRawResult {
    if trust.is_trusted() {
        return git_raw_env(cwd, args, envs, timeout).await;
    }
    let hooks = empty_hooks_dir();
    if let Err(err) = tokio::fs::create_dir_all(&hooks).await {
        // Git treats a missing hooks folder as "no hooks", so the run stays safe.
        log::warn!("git: could not create the empty hooks folder: {err}");
    }
    let prefix = untrusted_config(&hooks);
    let mut full: Vec<&str> = prefix.iter().map(String::as_str).collect();
    full.extend_from_slice(args);
    let mut env: Vec<(&str, &str)> = envs.to_vec();
    env.push(UNTRUSTED_SSH);
    git_raw_env(cwd, &full, &env, timeout).await
}

#[cfg(test)]
#[path = "repo_trust.test.rs"]
mod tests;
