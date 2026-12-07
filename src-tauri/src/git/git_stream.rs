// Runs git with its stdout handed to a sink chunk by chunk, so a huge output never sits in memory
// whole. The sink decides when it has seen enough, and git is killed at that point.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt};

use super::git::{build_git_command, GitRawResult};
use super::repo_trust::RepoTrust;

const CHUNK_BYTES: usize = 64 * 1024;
/// Git's own error text is short; the rest of stderr is drained and dropped.
const STDERR_KEEP_BYTES: u64 = 64 * 1024;

fn failure(stderr: impl Into<String>) -> (GitRawResult, bool) {
    let result = GitRawResult {
        stdout: String::new(),
        stderr: stderr.into(),
        code: 1,
    };
    (result, false)
}

/// Keeps the head of `reader` and drains the rest so git never blocks writing stderr.
async fn keep_head(mut reader: impl AsyncRead + Unpin) -> Vec<u8> {
    let mut kept = Vec::new();
    let _ = (&mut reader)
        .take(STDERR_KEEP_BYTES)
        .read_to_end(&mut kept)
        .await;
    let _ = tokio::io::copy(&mut reader, &mut tokio::io::sink()).await;
    kept
}

/// Feeds stdout to `sink` until it returns `false` (then git is killed and the flag is `true`) or
/// the output ends. The returned `stdout` is always empty; the exit code is `0` after a kill.
pub async fn git_stream_env(
    cwd: &Path,
    args: &[&str],
    envs: &[(&str, &str)],
    timeout: Option<Duration>,
    mut sink: impl FnMut(&[u8]) -> bool,
) -> (GitRawResult, bool) {
    let mut command = match build_git_command(RepoTrust::Untrusted, cwd, args) {
        Ok(command) => command,
        Err(result) => return (result, false),
    };
    command
        .envs(envs.iter().copied())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let run = async {
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(err) => return failure(err.to_string()),
        };
        let (Some(mut stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
            return failure("git stdio was not piped");
        };
        let stderr_task = tokio::spawn(keep_head(stderr));
        let mut chunk = vec![0u8; CHUNK_BYTES];
        let mut stopped = false;
        loop {
            match stdout.read(&mut chunk).await {
                Ok(0) => break,
                Ok(read) => {
                    if !sink(&chunk[..read]) {
                        stopped = true;
                        break;
                    }
                }
                Err(err) => return failure(err.to_string()),
            }
        }
        if stopped {
            let _ = child.kill().await;
        }
        let code = match child.wait().await {
            Ok(_) if stopped => 0,
            Ok(status) => status.code().unwrap_or(1),
            Err(_) => 1,
        };
        let stderr = stderr_task.await.unwrap_or_default();
        let result = GitRawResult {
            stdout: String::new(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
            code,
        };
        (result, stopped)
    };
    match timeout {
        // The dropped future drops the child, and `kill_on_drop` stops it.
        Some(duration) => tokio::time::timeout(duration, run)
            .await
            .unwrap_or_else(|_| failure("git command timed out")),
        None => run.await,
    }
}

/// Stdout up to `limit` bytes; the flag is `true` when git had more, in which case it was killed.
pub async fn git_capped_env(
    cwd: &Path,
    args: &[&str],
    envs: &[(&str, &str)],
    limit: usize,
    timeout: Option<Duration>,
) -> (GitRawResult, bool) {
    let mut kept: Vec<u8> = Vec::new();
    let (mut result, overflowed) = git_stream_env(cwd, args, envs, timeout, |chunk| {
        let room = limit - kept.len();
        if chunk.len() > room {
            kept.extend_from_slice(&chunk[..room]);
            return false;
        }
        kept.extend_from_slice(chunk);
        true
    })
    .await;
    result.stdout = String::from_utf8_lossy(&kept).into_owned();
    (result, overflowed)
}
