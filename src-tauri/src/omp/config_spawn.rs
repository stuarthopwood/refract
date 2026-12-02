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
    spawn_omp_with(omp_resolver(), args, strip_env_vars, |_| {}).await
}

pub(in crate::omp) type Resolver = Box<dyn FnOnce() -> Result<PathBuf, String> + Send>;

pub(in crate::omp) fn omp_resolver() -> Resolver {
    #[cfg(test)]
    {
        if let Some(path) = stub_omp::current() {
            return Box::new(move || Ok(path));
        }
    }
    Box::new(resolve_omp)
}

/// `resolve` and `on_spawned` are the test seams: a test blocks the lookup past its deadline, and
/// `on_spawned` hands it the child's pipe, whose EOF proves the child died.
pub(super) async fn spawn_omp_with(
    resolve: impl FnOnce() -> Result<PathBuf, String> + Send + 'static,
    args: &[&str],
    strip_env_vars: &[&str],
    on_spawned: impl FnOnce(&mut Child) + Send + 'static,
) -> Result<(PathBuf, Child), OmpConfigError> {
    let cwd = ensure_scratch_dir().await?;
    let args: Vec<String> = args.iter().map(|arg| (*arg).to_string()).collect();
    let strip_env_vars: Vec<String> = strip_env_vars
        .iter()
        .map(|var| (*var).to_string())
        .collect();
    let spawn_cwd = cwd.clone();
    // The deadline can drop this await while the blocking thread is still running. The thread may
    // then finish after the caller released the lock, and the late child is killed on drop.
    let child = tokio::task::spawn_blocking(move || {
        let omp_path =
            resolve().map_err(|err| OmpConfigError::new(OmpConfigErrorCode::OmpNotFound, err))?;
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
        let mut child = command.spawn().map_err(|err| map_spawn_error(&err))?;
        on_spawned(&mut child);
        Ok(child)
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

/// Points a test's own `spawn_omp` calls at a stub executable. Thread-local, so tests on other
/// threads keep resolving the real `omp`; the test needs a current-thread runtime.
#[cfg(test)]
pub(in crate::omp) mod stub_omp {
    use std::cell::RefCell;
    use std::path::PathBuf;

    thread_local! {
        static STUB: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
    }

    pub(crate) struct UseStub;

    impl UseStub {
        pub(crate) fn new(path: PathBuf) -> Self {
            STUB.with(|stub| *stub.borrow_mut() = Some(path));
            Self
        }
    }

    impl Drop for UseStub {
        fn drop(&mut self) {
            STUB.with(|stub| *stub.borrow_mut() = None);
        }
    }

    pub(super) fn current() -> Option<PathBuf> {
        STUB.with(|stub| stub.borrow().clone())
    }
}
