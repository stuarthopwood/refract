// Generates a commit message with `omp commit --dry-run`. The run uses a throwaway copy of the
// index (`GIT_INDEX_FILE`), so the user's staged selection is never touched, and at most one run
// per Session is in flight. A failed run is always an error, never a partial message.

use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tokio::process::Command;
use tokio::sync::Notify;
#[cfg(windows)]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

use crate::git::commit_message_index::{PrepareError, TempIndex, MAX_DIFF_BYTES};
use crate::git::commit_message_parse::{
    parse_commit_message, stderr_flags_invalid_message, CommitMessageFailure,
};
use crate::process::child_tree::kill_tree;
use crate::session::agent::AgentError;

/// Model calls on a large diff are slow; this is far past the 15 s a config call gets.
const DEADLINE: Duration = Duration::from_secs(120);
/// Shown in the UI when neither the `commit` nor the `default` role names a model.
const DEFAULT_MODEL_LABEL: &str = "default";
/// `omp` can split a large change into several commits unless it is told not to.
const SINGLE_COMMIT_CONTEXT: &str =
    "Write exactly one commit message for these changes. Do not propose a split into several commits.";

#[derive(Debug)]
pub struct CommitMessageError {
    /// An `IpcErrorCode` wire value.
    pub code: &'static str,
    pub message: String,
}

impl CommitMessageError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn failed(failure: CommitMessageFailure) -> Self {
        Self::new("commit-message-failed", failure.user_message())
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageResult {
    pub subject: String,
    /// Empty when the model wrote none.
    pub body: String,
    pub model: String,
    pub bytes_sent: usize,
    /// Worktree-relative secret paths that were withheld from the model.
    pub skipped: Vec<String>,
    pub truncated: bool,
}

pub(crate) struct Options {
    pub deadline: Duration,
    pub diff_cap: usize,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            deadline: DEADLINE,
            diff_cap: MAX_DIFF_BYTES,
        }
    }
}

/// Process-wide, like the `omp` invocation lock: a Session has at most one generation running.
static IN_FLIGHT: LazyLock<Mutex<HashMap<String, Arc<Notify>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// The Session's slot in `IN_FLIGHT`, released on every exit path.
struct InFlight {
    session_id: String,
    cancel: Arc<Notify>,
}

impl InFlight {
    fn claim(session_id: &str) -> Result<Self, CommitMessageError> {
        let mut running = IN_FLIGHT.lock().unwrap_or_else(PoisonError::into_inner);
        if running.contains_key(session_id) {
            return Err(CommitMessageError::new(
                "duplicate",
                "A commit message is already being generated for this Session.",
            ));
        }
        let cancel = Arc::new(Notify::new());
        running.insert(session_id.to_string(), Arc::clone(&cancel));
        Ok(Self {
            session_id: session_id.to_string(),
            cancel,
        })
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        IN_FLIGHT
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.session_id);
    }
}

/// Stops the Session's running generation, if any. The run itself kills the process tree and
/// drops the temp index when it sees the signal; the permit survives a cancel that arrives early.
pub fn cancel(session_id: &str) {
    let running = IN_FLIGHT.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(cancel) = running.get(session_id) {
        cancel.notify_one();
    }
}

/// Kills `omp` and everything it started when the run ends early (cancel, deadline, dropped
/// future). `kill_on_drop` alone would leave the model subprocesses running.
struct KillTreeOnDrop(Option<u32>);

impl KillTreeOnDrop {
    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for KillTreeOnDrop {
    fn drop(&mut self) {
        if let Some(pid) = self.0 {
            kill_tree(pid);
        }
    }
}

pub async fn generate(
    session_id: &str,
    worktree: &Path,
) -> Result<CommitMessageResult, CommitMessageError> {
    generate_with(
        session_id,
        worktree,
        crate::session::model::commit_role_selector(),
        Options::default(),
    )
    .await
}

/// `selector` is polled only after the Session's slot is claimed, so a second call is refused
/// before it spends time reading the role config.
pub(crate) async fn generate_with(
    session_id: &str,
    worktree: &Path,
    selector: impl Future<Output = Result<Option<String>, AgentError>>,
    options: Options,
) -> Result<CommitMessageResult, CommitMessageError> {
    let claim = InFlight::claim(session_id)?;
    let run = tokio::time::timeout(options.deadline, run(worktree, selector, options.diff_cap));
    tokio::select! {
        finished = run => finished.unwrap_or_else(|_| {
            Err(CommitMessageError::new("timeout", "Generating the commit message took too long."))
        }),
        () = claim.cancel.notified() => {
            Err(CommitMessageError::new("cancelled", "Commit message generation was cancelled."))
        }
    }
}

async fn run(
    worktree: &Path,
    selector: impl Future<Output = Result<Option<String>, AgentError>>,
    diff_cap: usize,
) -> Result<CommitMessageResult, CommitMessageError> {
    let selector = selector
        .await
        .map_err(|err| CommitMessageError::new("omp-probe-failed", err.message))?;
    // Declared before the kill guard below, so on an early exit the process dies before the
    // folder holding its index is removed.
    let temp = TempIndex::create(worktree).await.map_err(git_failed)?;
    let prepared = temp.prepare(diff_cap).await.map_err(|err| match err {
        PrepareError::Git(err) => git_failed(err),
        PrepareError::NothingToDescribe => CommitMessageError::new(
            "commit-message-failed",
            "There is nothing to describe: no changes, or only secret and binary files.",
        ),
    })?;

    let child = spawn_commit(worktree, temp.index_file(), selector.as_deref()).await?;
    let mut kill = KillTreeOnDrop(child.id());
    let waited = child.wait_with_output().await;
    kill.disarm();
    let output = waited.map_err(|err| {
        CommitMessageError::new("omp-probe-failed", format!("omp exited abnormally: {err}"))
    })?;

    let stderr = String::from_utf8_lossy(&output.stderr);
    if stderr_flags_invalid_message(&stderr) {
        return Err(CommitMessageError::failed(CommitMessageFailure::Fallback));
    }
    if !output.status.success() {
        return Err(CommitMessageError::new(
            "omp-probe-failed",
            format!(
                "omp could not generate a commit message (exit code {}).",
                output
                    .status
                    .code()
                    .map_or_else(|| "unknown".to_string(), |code| code.to_string())
            ),
        ));
    }
    let message = parse_commit_message(&String::from_utf8_lossy(&output.stdout))
        .map_err(CommitMessageError::failed)?;
    Ok(CommitMessageResult {
        subject: message.subject,
        body: message.body,
        model: selector.unwrap_or_else(|| DEFAULT_MODEL_LABEL.to_string()),
        bytes_sent: prepared.bytes_sent,
        skipped: prepared.skipped,
        truncated: prepared.truncated,
    })
}

fn git_failed(err: crate::git::git::GitError) -> CommitMessageError {
    CommitMessageError::new(err.code.as_str(), err.message)
}

/// The `PATH` lookup and the spawn block the thread, so they run off the async threads. A child
/// that spawns after the caller gave up is killed when the handle drops.
async fn spawn_commit(
    worktree: &Path,
    index_file: &Path,
    selector: Option<&str>,
) -> Result<tokio::process::Child, CommitMessageError> {
    let resolve = super::config::spawn::omp_resolver();
    let worktree: PathBuf = worktree.to_path_buf();
    let index_file: PathBuf = index_file.to_path_buf();
    let mut args: Vec<String> = ["commit", "--dry-run", "--no-changelog"]
        .map(String::from)
        .to_vec();
    if let Some(selector) = selector {
        args.extend(["--model".to_string(), selector.to_string()]);
    }
    args.extend(["-c".to_string(), SINGLE_COMMIT_CONTEXT.to_string()]);

    tokio::task::spawn_blocking(move || {
        let omp_path = resolve().map_err(|err| CommitMessageError::new("omp-probe-failed", err))?;
        let mut command = Command::new(omp_path);
        command
            .args(&args)
            .current_dir(&worktree)
            .env("GIT_INDEX_FILE", &index_file)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(CREATE_NO_WINDOW.0);
        command.spawn().map_err(|err| {
            CommitMessageError::new("omp-probe-failed", format!("Could not start omp: {err}"))
        })
    })
    .await
    .map_err(|err| {
        CommitMessageError::new("omp-probe-failed", format!("Could not start omp: {err}"))
    })?
}

#[cfg(test)]
#[path = "commit_message_tests.rs"]
mod tests;
