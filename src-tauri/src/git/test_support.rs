// Real git repos, since a mocked git proves nothing about the safety properties under test.
// Scratch dirs live in a `test_scratch` TempDir that is removed when the test thread ends.

use std::path::{Path, PathBuf};

use tokio::process::Command;

/// Creates a fresh repository with one commit on `main`.
pub(crate) async fn init_repo() -> PathBuf {
    let dir = crate::test_scratch::path(format!("refract-git-test-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir)
        .await
        .expect("create temp repo dir");
    run_git(&dir, &["init", "--initial-branch=main", "-q"]).await;
    run_git(&dir, &["config", "user.email", "test@example.com"]).await;
    run_git(&dir, &["config", "user.name", "Test"]).await;
    tokio::fs::write(dir.join("README.md"), b"seed\n")
        .await
        .expect("write seed file");
    run_git(&dir, &["add", "."]).await;
    run_git(&dir, &["commit", "-q", "-m", "seed"]).await;
    dir
}

/// A repository on `main` whose `origin` is a local bare repository, so push behaviour is real
/// without a network. Nothing is pushed yet. Returns `(repo, origin)`.
pub(crate) async fn init_repo_with_origin() -> (PathBuf, PathBuf) {
    let repo = init_repo().await;
    let origin = crate::test_scratch::path(format!("refract-git-origin-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&origin)
        .await
        .expect("create bare origin dir");
    run_git(&origin, &["init", "--bare", "--initial-branch=main", "-q"]).await;
    let url = origin.to_str().expect("utf-8 scratch path");
    run_git(&repo, &["remote", "add", "origin", url]).await;
    (repo, origin)
}

/// `git <args>` stdout, trimmed; panics when git fails so a broken fixture is loud.
pub(crate) async fn git_stdout(cwd: &Path, args: &[&str]) -> String {
    let result = crate::git::git::git_raw(cwd, args, None).await;
    assert_eq!(result.code, 0, "git {args:?}: {}", result.stderr);
    result.stdout.trim().to_string()
}

pub(crate) async fn run_git(cwd: &Path, args: &[&str]) {
    let status = Command::new("git")
        .args(args)
        .envs(crate::test_scratch::GIT_ISOLATION_ENV)
        .current_dir(cwd)
        .status()
        .await
        .expect("spawn git");
    assert!(status.success(), "git {args:?} failed in {}", cwd.display());
}
