// The `--agent-name` pair of a launch. omp 19.4.3 added the flag; an older omp rejects an unknown
// flag, so the pair is added only when the installed version is known to accept it.

use super::config::{installed_version_with, OmpExecutor, RealOmpExecutor};
use crate::personas::task_name;

/// The first omp version with `--agent-name`.
const FIRST_VERSION: (u32, u32, u32) = (19, 4, 3);

/// `--agent-name <name>` when there is a valid name (ASCII alphanumeric, see `task_name`) and
/// `installed` is at least the first version that has the flag; nothing for no name, an invalid
/// one (so a stored value can never smuggle in a flag), an older omp or an unknown version.
pub(super) fn flag_args(name: Option<&str>, installed: Option<(u32, u32, u32)>) -> Vec<String> {
    match (name.map(str::trim), installed) {
        (Some(name), Some(version)) if task_name::is_valid(name) && version >= FIRST_VERSION => {
            vec!["--agent-name".to_string(), name.to_string()]
        }
        _ => Vec::new(),
    }
}

/// Asks `executor` for the version only when there is a name to pass. A failed version read starts
/// the launch without the flag: Refract shows the name either way.
pub(super) async fn launch_args_with(
    executor: &dyn OmpExecutor,
    name: Option<&str>,
) -> Vec<String> {
    if name.is_none() {
        return Vec::new();
    }
    let installed = match installed_version_with(executor).await {
        Ok(version) => Some(version),
        Err(err) => {
            log::warn!(
                "omp: no agent name passed, the version is unknown: {}",
                err.message
            );
            None
        }
    };
    flag_args(name, installed)
}

pub(super) async fn launch_args(name: Option<&str>) -> Vec<String> {
    launch_args_with(&RealOmpExecutor, name).await
}

#[cfg(test)]
#[path = "agent_name.test.rs"]
mod tests;
