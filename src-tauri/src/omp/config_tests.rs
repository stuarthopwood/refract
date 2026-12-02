// Test suite for `omp/config.rs`, kept in a sibling file to stay under the line cap.
use super::*;
use std::process::Stdio;

use tokio::process::Command;
#[cfg(windows)]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

#[test]
fn validate_config_key_accepts_plain_and_dotted_identifiers_and_rejects_flags_and_malformed_dots() {
    assert!(validate_config_key("modelRoles").is_ok());
    assert!(validate_config_key("cycleOrder").is_ok());
    assert!(validate_config_key("-1").is_err());
    assert!(validate_config_key("--json").is_err());
    assert!(validate_config_key("composer.predictions").is_ok());
    assert!(validate_config_key("a..b").is_err());
    assert!(validate_config_key("a.-b").is_err());
    assert!(validate_config_key("a.").is_err());
    assert!(validate_config_key("").is_err());
}

#[test]
fn map_spawn_error_maps_not_found_to_omp_not_found_and_everything_else_to_omp_failed() {
    let not_found = io::Error::from(io::ErrorKind::NotFound);
    assert_eq!(
        map_spawn_error(&not_found).code,
        OmpConfigErrorCode::OmpNotFound
    );

    let permission_denied = io::Error::from(io::ErrorKind::PermissionDenied);
    assert_eq!(
        map_spawn_error(&permission_denied).code,
        OmpConfigErrorCode::OmpFailed
    );
}

#[test]
fn timeout_error_is_always_the_timeout_code() {
    assert_eq!(timeout_error().code, OmpConfigErrorCode::Timeout);
}

#[test]
fn map_run_result_maps_nonzero_exit_and_oversized_stdout() {
    let err = map_run_result(false, b"", b"boom", "custom failure message").unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::OmpFailed);
    assert_eq!(err.message, "custom failure message");

    let huge = vec![0u8; MAX_STDOUT_BYTES + 1];
    let err = map_run_result(true, &huge, b"", "unused").unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::ParseFailed);
}

#[test]
fn map_run_result_truncates_a_non_ascii_stderr_tail_by_character_not_byte() {
    // A byte-index cut at 500 could land inside a multi-byte character; this stderr is all
    // multi-byte so any byte-based slice would panic, while the char-based one never does.
    let stderr = "✗".repeat(600);
    let result = map_run_result(false, b"", stderr.as_bytes(), "msg");
    assert!(result.is_err());
}

#[tokio::test]
async fn ensure_scratch_dir_recreates_after_external_removal() {
    // Its own root: removing the shared folder would pull the cwd from a parallel test's `omp`.
    let root = crate::test_scratch::path("omp-config-recreate");
    let mut dirs = crate::scratch::ProcessDirs::new();
    let first = ensure_scratch_dir_in(&root, &mut dirs).await.unwrap();
    assert!(tokio::fs::try_exists(&first).await.unwrap());
    tokio::fs::remove_dir(&first).await.unwrap();
    let second = ensure_scratch_dir_in(&root, &mut dirs).await.unwrap();
    assert!(tokio::fs::try_exists(&second).await.unwrap());
}

/// Fake executor that records argv, so the tests can check the exact `--json -- <value>` order.
struct RecordingExecutor {
    calls: AsyncMutex<Vec<Vec<String>>>,
    response: String,
}

impl OmpExecutor for RecordingExecutor {
    fn call<'a>(
        &'a self,
        args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(async move {
            self.calls.lock().await.push(args.to_vec());
            Ok(self.response.clone())
        })
    }
}

#[tokio::test]
async fn get_config_with_and_set_config_with_build_the_documented_argv() {
    let executor = RecordingExecutor {
        calls: AsyncMutex::new(Vec::new()),
        response: r#"{"key":"x","value":1}"#.to_string(),
    };
    get_config_with(&executor, "cycleOrder", &[]).await.unwrap();
    set_config_with(
        &executor,
        "cycleOrder",
        &Value::String("-1".to_string()),
        &[],
    )
    .await
    .unwrap();
    let calls = executor.calls.lock().await;
    assert_eq!(calls[0], vec!["config", "get", "cycleOrder", "--json"]);
    assert_eq!(
        calls[1],
        vec!["config", "set", "cycleOrder", "--json", "--", "\"-1\""]
    );
}

#[tokio::test]
async fn get_config_rejects_an_invalid_key_before_ever_calling_the_executor() {
    let executor = RecordingExecutor {
        calls: AsyncMutex::new(Vec::new()),
        response: String::new(),
    };
    let err = get_config_with(&executor, "--json", &[]).await.unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::InvalidValue);
    assert!(executor.calls.lock().await.is_empty());
}

#[tokio::test]
async fn installed_version_with_asks_for_the_version_and_reads_the_numbers() {
    let executor = RecordingExecutor {
        calls: AsyncMutex::new(Vec::new()),
        response: "omp/19.1.1\n".to_string(),
    };
    assert_eq!(installed_version_with(&executor).await.unwrap(), (19, 1, 1));
    assert_eq!(executor.calls.lock().await[0], vec!["--version"]);
}

#[tokio::test]
async fn installed_version_with_reports_output_that_holds_no_version() {
    let executor = RecordingExecutor {
        calls: AsyncMutex::new(Vec::new()),
        response: "unknown\n".to_string(),
    };
    let err = installed_version_with(&executor).await.unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::ParseFailed);
}

/// Regression for the pipe-drain hang: a child over the stdout cap must be killed and reported
/// promptly. Uses `ping` for the delay, not a `cmd` loop, which CI's Windows runner flags.
#[tokio::test]
async fn read_capped_output_kills_the_child_and_returns_immediately_once_stdout_exceeds_the_cap() {
    let mut command = Command::new("cmd");
    command
        .args([
            "/C",
            "echo 0123456789abcdef0123456789abcdef & ping -n 30 127.0.0.1 >nul",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW.0);
    let mut child = command.spawn().expect("spawn cmd");
    let stdout_pipe = child.stdout.take().expect("configured as piped above");
    let stderr_pipe = child.stderr.take().expect("configured as piped above");

    let result = tokio::time::timeout(
        Duration::from_secs(5),
        read_capped_output(&mut child, stdout_pipe, stderr_pipe, 16),
    )
    .await
    .expect("read_capped_output must return well within 5s, not hang through the ~29s ping delay");
    let err = result.unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::ParseFailed);

    // The kill lands asynchronously, so poll for the exit. A child left running would outlive the
    // bound by its whole ~29s delay.
    let exited = tokio::time::timeout(Duration::from_secs(5), async {
        while child.try_wait().expect("try_wait").is_none() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await;
    assert!(
        exited.is_ok(),
        "child should have been killed by read_capped_output, not left running"
    );
}

/// Implements only `call`, so `call_with_timeout` is the trait's default.
struct CallOnly(std::sync::Mutex<Vec<Vec<String>>>);

impl OmpExecutor for CallOnly {
    fn call<'a>(
        &'a self,
        args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        self.0.lock().unwrap().push(args.to_vec());
        Box::pin(async { Ok("reply".to_string()) })
    }
}

#[tokio::test]
async fn the_default_call_with_timeout_delegates_to_call() {
    let exec = CallOnly(std::sync::Mutex::new(Vec::new()));
    let args = vec!["--version".to_string()];
    let reply = exec
        .call_with_timeout(&args, "failed", &[], Duration::from_secs(1))
        .await
        .unwrap();
    assert_eq!(reply, "reply");
    assert_eq!(*exec.0.lock().unwrap(), vec![args]);
}

// A real `omp` call holds `OMP_INVOCATION_LOCK` for seconds. An in-process executor that queued
// behind it starved unrelated tests, so each test below holds the lock the way a real call would.
#[tokio::test]
async fn a_config_call_on_an_in_process_executor_never_waits_for_the_real_executors_lock() {
    let _held = OMP_INVOCATION_LOCK.lock().await;
    let executor = RecordingExecutor {
        calls: AsyncMutex::new(Vec::new()),
        response: r#"{"key":"x","value":1}"#.to_string(),
    };
    let read = tokio::time::timeout(
        Duration::from_secs(5),
        get_config_with(&executor, "modelRoles", &[]),
    )
    .await;
    assert!(read
        .expect("the call queued behind the real executor's lock")
        .is_ok());
}

#[tokio::test]
async fn a_refused_real_call_does_not_queue_behind_the_lock() {
    let _held = OMP_INVOCATION_LOCK.lock().await;
    let guard = refuse_real_omp::Forbid::new();
    let args = vec!["config".to_string(), "list".to_string()];
    let result = tokio::time::timeout(
        Duration::from_secs(5),
        RealOmpExecutor.call_config(&args, "failed", &[]),
    )
    .await;
    let err = result
        .expect("a refused call queued behind the lock")
        .expect_err("the guard must refuse the call");
    assert_eq!(err.code, OmpConfigErrorCode::OmpFailed);
    assert_eq!(guard.refused(), 1);
}

struct NeverAnswers;

impl OmpExecutor for NeverAnswers {
    fn call<'a>(
        &'a self,
        _args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(std::future::pending())
    }
}

#[tokio::test(start_paused = true)]
async fn the_default_config_call_is_bounded_by_the_config_deadline() {
    let args = vec!["config".to_string(), "list".to_string()];
    let err = NeverAnswers
        .call_config(&args, "failed", &[])
        .await
        .unwrap_err();
    assert_eq!(err.code, OmpConfigErrorCode::Timeout);
}

/// A short-lived stand-in for `omp`: the platform shell, with args that echo `output` and exit.
fn echo_stub_args(output: &str) -> (PathBuf, Vec<String>) {
    #[cfg(windows)]
    let (shell, flag) = ("cmd", "/C");
    #[cfg(not(windows))]
    let (shell, flag) = ("sh", "-c");
    let path = which::which_global(shell).expect("the platform shell is on PATH");
    (path, vec![flag.to_string(), format!("echo {output}")])
}

#[tokio::test]
async fn a_stalled_pre_spawn_step_times_out_releases_the_lock_and_the_next_call_proceeds() {
    // Real time with a short call deadline: a paused clock auto-advances while this call queues
    // behind another test holding the process-wide invocation lock, and fires the outer bound
    // first. The call deadline starts only once the lock is held, so queueing never spends it.
    let stalled_step = crate::scratch::hold_process_dirs().await;
    let version = vec!["--version".to_string()];
    let err = tokio::time::timeout(
        Duration::from_secs(60),
        RealOmpExecutor.locked_call(&version, "failed", &[], Duration::from_millis(200)),
    )
    .await
    .expect("the stalled call outlived its own deadline")
    .expect_err("the stalled step must end in a timeout");
    assert_eq!(err.code, OmpConfigErrorCode::Timeout);
    drop(stalled_step);

    let (stub, args) = echo_stub_args("omp/19.1.1");
    let _stub = spawn::stub_omp::UseStub::new(stub);
    let stdout = tokio::time::timeout(
        Duration::from_secs(60),
        RealOmpExecutor.locked_call(&args, "failed", &[], Duration::from_secs(30)),
    )
    .await
    .expect("the next call never got the invocation lock")
    .expect("the next call must run to completion");
    assert!(stdout.contains("omp/19.1.1"), "unexpected stdout: {stdout}");
}

/// The deadline drops a spawn whose blocking lookup is still running. The thread then finishes
/// late and spawns a child nobody waits on, which must die with its `Child` handle.
#[tokio::test]
async fn a_child_spawned_after_the_callers_deadline_is_killed_when_it_is_dropped() {
    #[cfg(windows)]
    let (long_lived, long_args) = ("ping", vec!["-n", "30", "127.0.0.1"]);
    #[cfg(not(windows))]
    let (long_lived, long_args) = ("sleep", vec!["30"]);
    let stub = which::which_global(long_lived).expect("the stub executable is on PATH");

    let (lookup_started_tx, lookup_started_rx) = tokio::sync::oneshot::channel::<()>();
    let (release_tx, release_rx) = tokio::sync::oneshot::channel::<()>();
    let (pipe_tx, pipe_rx) = tokio::sync::oneshot::channel::<ChildStdout>();
    let spawn = spawn::spawn_omp_with(
        move || {
            let _ = lookup_started_tx.send(());
            release_rx
                .blocking_recv()
                .expect("the test releases the lookup");
            Ok(stub)
        },
        &long_args,
        &[],
        move |child| {
            let stdout = child.stdout.take().expect("configured as piped");
            let _ = pipe_tx.send(stdout);
        },
    );
    // The caller's deadline, simulated: it fires once the lookup is blocking a thread, and
    // dropping the spawn future abandons it exactly as `timeout_at` does.
    tokio::select! {
        _ = spawn => panic!("the lookup is blocked, so the spawn cannot finish"),
        _ = lookup_started_rx => {}
    }

    release_tx.send(()).expect("the lookup is still waiting");
    let mut pipe = tokio::time::timeout(Duration::from_secs(10), pipe_rx)
        .await
        .expect("the abandoned spawn never produced a child")
        .expect("the child's pipe was handed out");
    // EOF on the pipe means the child exited; a live child would hold it open for ~29s.
    let mut sink = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), pipe.read_to_end(&mut sink))
        .await
        .expect("a child spawned after the deadline was left running")
        .expect("reading the dead child's pipe");
}
