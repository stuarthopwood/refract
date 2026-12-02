// Runs the real spawn path against a stub `omp` script and a real git repository, because a
// mocked process or git would prove nothing about the index and kill-on-cancel guarantees.
use std::path::{Path, PathBuf};
use std::time::Duration;

use super::*;
use crate::git::test_support::init_repo;
use crate::omp::config::spawn::stub_omp::UseStub;

const SELECTOR: &str = "anthropic/claude-test";

async fn selector() -> Result<Option<String>, AgentError> {
    Ok(Some(SELECTOR.to_string()))
}

/// The build is Windows-only, so the stub `omp` is a batch script; `body` is its `.cmd` text.
fn stub_script(dir: &Path, name: &str, body: &str) -> PathBuf {
    let path = dir.join(format!("{name}.cmd"));
    std::fs::write(&path, format!("@echo off\r\n{body}\r\n")).expect("write stub");
    path
}

/// Echoes its argv and `GIT_INDEX_FILE` into the message body, so a test can read back what
/// `omp` was given.
fn echo_stub(dir: &Path) -> PathBuf {
    stub_script(
        dir,
        "echo-omp",
        "echo Generated commit message:\r\necho feat(x): add y\r\necho.\r\necho - args %*\r\necho - index %GIT_INDEX_FILE%",
    )
}

fn started_file(dir: &Path) -> PathBuf {
    dir.join("started")
}

/// Writes `started` before it sleeps, so a test can tell the process really ran.
fn sleeping_stub(dir: &Path) -> PathBuf {
    let started = started_file(dir).to_string_lossy().into_owned();
    stub_script(
        dir,
        "sleep-omp",
        &format!("echo x> {started}\r\nping -n 30 127.0.0.1 >nul"),
    )
}

async fn change(repo: &Path, name: &str, text: &str) {
    tokio::fs::write(repo.join(name), text)
        .await
        .expect("write file");
}

fn is_running(session_id: &str) -> bool {
    IN_FLIGHT
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .contains_key(session_id)
}

async fn until_running(session_id: &str) {
    for _ in 0..500 {
        if is_running(session_id) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the run never started");
}

/// Waits for a stub to prove it ran, so a test cannot pass because omp never started.
async fn until_exists(file: &Path) {
    for _ in 0..3000 {
        if file.exists() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("{} never appeared", file.display());
}

async fn staged_for_real(repo: &Path) -> String {
    let output = tokio::process::Command::new("git")
        .args(["diff", "--cached", "--name-only"])
        .envs(crate::test_scratch::GIT_ISOLATION_ENV)
        .current_dir(repo)
        .output()
        .await
        .expect("git diff");
    String::from_utf8_lossy(&output.stdout).into_owned()
}

#[tokio::test]
async fn a_run_returns_the_parsed_message_and_leaves_the_real_index_alone() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    change(&repo, ".env", "TOKEN=abc\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let _stub = UseStub::new(echo_stub(tools.path()));
    let real_index = tokio::fs::read(repo.join(".git").join("index"))
        .await
        .unwrap();

    let result = generate_with("s-ok", &repo, selector(), Options::default())
        .await
        .expect("a message");

    assert_eq!(result.subject, "feat(x): add y");
    assert_eq!(result.model, SELECTOR);
    assert_eq!(result.skipped, [".env"]);
    assert!(result.bytes_sent > 0);
    assert!(!result.truncated);
    for expected in [
        "commit --dry-run --no-changelog --model anthropic/claude-test -c",
        "split into several commits",
        "commit-index",
    ] {
        assert!(
            result.body.contains(expected),
            "{expected} missing: {}",
            result.body
        );
    }
    assert_eq!(
        tokio::fs::read(repo.join(".git").join("index"))
            .await
            .unwrap(),
        real_index
    );
    assert_eq!(staged_for_real(&repo).await.trim(), "");
    assert!(!is_running("s-ok"), "the slot is released after a run");
}

#[tokio::test]
async fn without_a_configured_model_no_model_flag_is_passed_and_the_label_is_default() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let _stub = UseStub::new(echo_stub(tools.path()));

    let result = generate_with("s-nomodel", &repo, async { Ok(None) }, Options::default())
        .await
        .expect("a message");

    assert_eq!(result.model, "default");
    assert!(!result.body.contains("--model"), "{}", result.body);
}

#[tokio::test]
async fn a_fallback_message_is_an_error_not_a_message() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let stub = stub_script(
        tools.path(),
        "fallback-omp",
        "echo Warnings:\r\necho - model failed\r\necho Generated commit message:\r\necho chore: update files",
    );
    let _stub = UseStub::new(stub);

    let err = generate_with("s-fallback", &repo, selector(), Options::default())
        .await
        .expect_err("the fallback must fail");

    assert_eq!(err.code, "commit-message-failed");
    assert_eq!(err.message, CommitMessageFailure::Fallback.user_message());
}

#[tokio::test]
async fn a_nonzero_exit_is_omp_probe_failed() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let _stub = UseStub::new(stub_script(tools.path(), "fail-omp", "exit /b 3"));

    let err = generate_with("s-exit", &repo, selector(), Options::default())
        .await
        .expect_err("a failing omp must fail");

    assert_eq!(err.code, "omp-probe-failed");
    assert!(err.message.contains('3'), "{}", err.message);
}

#[tokio::test]
async fn a_missing_omp_is_omp_probe_failed() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let _stub = UseStub::new(tools.path().join("no-such-omp"));

    let err = generate_with("s-missing", &repo, selector(), Options::default())
        .await
        .expect_err("a missing omp must fail");

    assert_eq!(err.code, "omp-probe-failed");
}

#[tokio::test]
async fn a_repository_with_nothing_to_describe_never_starts_omp() {
    let repo = init_repo().await;
    let tools = tempfile::tempdir().expect("tempdir");
    // Would fail the assertion on the code below if the run reached the spawn.
    let _stub = UseStub::new(tools.path().join("no-such-omp"));

    let err = generate_with("s-clean", &repo, selector(), Options::default())
        .await
        .expect_err("nothing to describe");

    assert_eq!(err.code, "commit-message-failed");
}

#[tokio::test]
async fn a_run_past_its_deadline_times_out_and_frees_the_slot() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let _stub = UseStub::new(sleeping_stub(tools.path()));
    // An hour never races the real prep work; the clock is jumped past it only once omp has started,
    // so the deadline can neither fire before omp ran nor depend on how loaded the machine is.
    let options = Options {
        deadline: Duration::from_secs(3600),
        ..Options::default()
    };

    let run = generate_with("s-timeout", &repo, selector(), options);
    let expire = async {
        until_exists(&started_file(tools.path())).await;
        tokio::time::pause();
        tokio::time::advance(Duration::from_secs(3601)).await;
    };
    let (result, ()) = tokio::join!(run, expire);

    assert_eq!(result.expect_err("the deadline must fire").code, "timeout");
    assert!(!is_running("s-timeout"));
}

#[tokio::test]
async fn cancel_ends_a_running_generation_and_a_second_call_is_refused_meanwhile() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let _stub = UseStub::new(sleeping_stub(tools.path()));

    let first = generate_with("s-cancel", &repo, selector(), Options::default());
    let rest = async {
        until_running("s-cancel").await;
        until_exists(&started_file(tools.path())).await;
        let duplicate = generate_with("s-cancel", &repo, selector(), Options::default()).await;
        // The refused duplicate must not release the first run's slot.
        assert!(is_running("s-cancel"));
        cancel("s-cancel");
        duplicate
    };
    let (first, duplicate) = tokio::join!(first, rest);

    assert_eq!(duplicate.expect_err("duplicate").code, "duplicate");
    assert_eq!(first.expect_err("cancelled").code, "cancelled");
    assert!(!is_running("s-cancel"));
    assert_eq!(staged_for_real(&repo).await.trim(), "");
}

#[test]
fn cancelling_when_nothing_runs_is_a_no_op() {
    cancel("s-idle");
    assert!(!is_running("s-idle"));
}

#[tokio::test]
async fn a_cancel_stops_the_whole_process_tree() {
    let repo = init_repo().await;
    change(&repo, "README.md", "changed\n").await;
    let tools = tempfile::tempdir().expect("tempdir");
    let started = started_file(tools.path());
    let inner = tools.path().join("inner");
    let marker = tools.path().join("survived");
    let text = |path: &Path| path.to_string_lossy().into_owned();
    // The inner shell writes the marker about 3 s in; killing only the outer shell would not stop it.
    let stub = stub_script(
        tools.path(),
        "marker-omp",
        &format!(
            "echo x> {}\r\ncmd /c \"echo x> {} & ping -n 4 127.0.0.1 >nul & echo x> {}\"",
            text(&started),
            text(&inner),
            text(&marker)
        ),
    );
    let _stub = UseStub::new(stub);

    let first = generate_with("s-tree", &repo, selector(), Options::default());
    let rest = async {
        until_running("s-tree").await;
        // The inner shell must exist before the kill, or the tree walk proves nothing.
        until_exists(&started).await;
        until_exists(&inner).await;
        cancel("s-tree");
    };
    let (first, ()) = tokio::join!(first, rest);
    assert_eq!(first.expect_err("cancelled").code, "cancelled");

    // The marker lands about 3 s after the inner shell started; give it well past that.
    for _ in 0..80 {
        assert!(!marker.exists(), "the killed script still finished");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!marker.exists(), "the killed script still finished");
}
