// The one place a `gh` child is configured, split from `gh.rs` (#806) so a test can read the
// command it builds without spawning anything.

use std::path::Path;

use tokio::process::Command;

use crate::git::repo_trust::{self, RepoTrust};

/// Windows-only: `CREATE_NO_WINDOW` so no console flashes for the `gh` child.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// `gh <args>` in `cwd`; an untrusted Project's git hardening rides in the environment because
/// `gh` spawns git itself, a trusted run changes nothing.
pub(super) fn build(gh_path: &Path, cwd: &Path, args: &[&str], trust: RepoTrust) -> Command {
    let mut command = Command::new(gh_path);
    command
        .args(args)
        .current_dir(cwd)
        .creation_flags(CREATE_NO_WINDOW);
    command.kill_on_drop(true);
    repo_trust::apply_child_env(&mut command, trust);
    command
}

#[cfg(test)]
#[path = "gh_command.test.rs"]
mod tests;
