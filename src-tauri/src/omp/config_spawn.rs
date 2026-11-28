// Everything a config call does before it waits on `omp`: scratch dir, `omp` lookup, spawn.
use std::path::PathBuf;
use std::process::Stdio;

use tokio::process::{Child, Command};
#[cfg(windows)]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

use super::{ensure_scratch_dir, map_spawn_error, OmpConfigError, OmpConfigErrorCode};
use crate::process::executables::resolve_omp;

/// The `PATH` lookup and the spawn block the thread, so they run off the async threads and the
/// caller's deadline can abandon them. A child that spawns after that is killed when dropped.
pub(super) async fn spawn_omp(
    args: &[&str],
    strip_env_vars: &[&str],
) -> Result<(PathBuf, Child), OmpConfigError> {
    let cwd = ensure_scratch_dir().await?;
    let args: Vec<String> = args.iter().map(|arg| (*arg).to_string()).collect();
    let strip_env_vars: Vec<String> = strip_env_vars
        .iter()
        .map(|var| (*var).to_string())
        .collect();
    let spawn_cwd = cwd.clone();
    let child = tokio::task::spawn_blocking(move || {
        let omp_path = resolve_omp()
            .map_err(|err| OmpConfigError::new(OmpConfigErrorCode::OmpNotFound, err))?;
        let mut command = Command::new(&omp_path);
        command
            .args(&args)
            .current_dir(&spawn_cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // A timed-out `omp` must not outlive the call: an orphaned process could still write late,
            // past the lock this call holds.
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW.0);
        for var in &strip_env_vars {
            command.env_remove(var);
        }
        command.spawn().map_err(|err| map_spawn_error(&err))
    })
    .await
    .map_err(|err| {
        OmpConfigError::new(
            OmpConfigErrorCode::OmpFailed,
            format!("Could not start omp: {err}"),
        )
    })??;
    Ok((cwd, child))
}
