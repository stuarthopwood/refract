// Consent before loading a Project's agent configuration (FR-609): a repository the developer did
// not trust can define programs in its own `.git` that git then runs. This is the one place that
// switches them off for Refract's own git calls.

use std::ffi::OsString;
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

/// Environment values that outrank the Project's own config, so a hostile `.git/config` cannot name
/// the program ssh or the proxy runs, and ssh never prompts. A user's own value for either is kept.
const UNTRUSTED_ENV: [(&str, &str); 2] = [
    ("GIT_SSH_COMMAND", "ssh -o BatchMode=yes"),
    ("GIT_PROXY_COMMAND", ""),
];

/// A Refract-owned folder with no hooks in it, for `core.hooksPath` to point at. Made once; git
/// treats a missing folder as "no hooks", so a failure to create it stays safe.
static EMPTY_HOOKS: LazyLock<PathBuf> = LazyLock::new(|| {
    let dir = crate::data_dir().join("empty-hooks");
    if let Err(err) = std::fs::create_dir_all(&dir) {
        log::warn!("git: could not create the empty hooks folder: {err}");
    }
    dir
});

/// Settings an untrusted Project's own config must not decide. Git has no wildcard override for
/// `filter.<name>.*`, `merge.<name>.driver`, `diff.<name>.textconv`, `alias.*` or
/// `remote.<name>.uploadpack`/`receivepack` (the last runs a local program only for a path remote),
/// so those stay reachable and the trust prompt is the real control for them. An empty
/// `credential.helper` resets the helper list, so an untrusted Project cannot name a program that
/// receives credentials; an empty `core.askPass` does the same for the password prompt program.
const NEUTRALISED: [(&str, &str); 10] = [
    ("core.fsmonitor", "false"),
    ("core.pager", "cat"),
    ("core.askPass", ""),
    ("core.gitProxy", ""),
    ("credential.helper", ""),
    ("gpg.program", "gpg"),
    ("gpg.openpgp.program", "gpg"),
    ("gpg.x509.program", "gpgsm"),
    ("gpg.ssh.program", "ssh-keygen"),
    ("protocol.ext.allow", "never"),
];

/// The one list of config overrides for an untrusted Project; empty when trusted. `config_args`
/// passes it to git as `-c`, `apply_config_env` to a child that runs git for us.
fn config_pairs(trust: RepoTrust) -> Vec<(&'static str, String)> {
    if trust.is_trusted() {
        return Vec::new();
    }
    let mut pairs = vec![("core.hooksPath", EMPTY_HOOKS.to_string_lossy().into_owned())];
    pairs.extend(
        NEUTRALISED
            .iter()
            .map(|(key, value)| (*key, value.to_string())),
    );
    pairs
}

/// The leading `-c` pairs that make git ignore the repository's own hooks, filesystem monitor,
/// credential helper, pager, signing programs and `ext::` transport; empty when trusted.
pub(super) fn config_args(trust: RepoTrust) -> Vec<String> {
    config_pairs(trust)
        .into_iter()
        .flat_map(|(key, value)| ["-c".to_string(), format!("{key}={value}")])
        .collect()
}

/// The user's environment as the hardening reads it; a parameter so a test can describe a user
/// who already set a variable without changing the process's own environment.
type EnvLookup<'a> = &'a dyn Fn(&str) -> Option<OsString>;

fn process_env(name: &str) -> Option<OsString> {
    std::env::var_os(name)
}

/// Pins the programs ssh and the git proxy would run for an untrusted Project, unless the user's
/// own environment already names them.
pub(crate) fn apply_env(command: &mut Command, trust: RepoTrust) {
    apply_env_from(command, trust, &process_env);
}

fn apply_env_from(command: &mut Command, trust: RepoTrust, env: EnvLookup) {
    if trust.is_trusted() {
        return;
    }
    for (name, value) in UNTRUSTED_ENV {
        if env(name).is_none() {
            command.env(name, value);
        }
    }
}

/// `config_args` as `GIT_CONFIG_COUNT`/`KEY_n`/`VALUE_n`, for a child (`gh`) that spawns git
/// itself. The user's own entries keep their slots; ours come after them and win.
fn apply_config_env(command: &mut Command, trust: RepoTrust, env: EnvLookup) {
    let pairs = config_pairs(trust);
    if pairs.is_empty() {
        return;
    }
    let inherited = env("GIT_CONFIG_COUNT")
        .and_then(|count| {
            count
                .to_str()
                .and_then(|text| text.trim().parse::<usize>().ok())
        })
        .unwrap_or(0);
    for (offset, (key, value)) in pairs.iter().enumerate() {
        let slot = inherited + offset;
        command.env(format!("GIT_CONFIG_KEY_{slot}"), key);
        command.env(format!("GIT_CONFIG_VALUE_{slot}"), value);
    }
    command.env("GIT_CONFIG_COUNT", (inherited + pairs.len()).to_string());
}

/// Everything an untrusted Project's git-spawning child needs in its environment. `GIT_ASKPASS`
/// outranks `core.askPass`, so it is emptied here; git then never starts a prompt program.
pub(crate) fn apply_child_env(command: &mut Command, trust: RepoTrust) {
    apply_child_env_from(command, trust, &process_env);
}

fn apply_child_env_from(command: &mut Command, trust: RepoTrust, env: EnvLookup) {
    apply_env_from(command, trust, env);
    apply_config_env(command, trust, env);
    if !trust.is_trusted() {
        command.env("GIT_ASKPASS", "");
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
