use std::path::Path;

use super::*;
use crate::git::test_support::{init_repo, run_git};

async fn write(repo: &Path, name: &str, bytes: &[u8]) {
    let path = repo.join(name);
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await.expect("mkdir");
    }
    tokio::fs::write(path, bytes).await.expect("write file");
}

async fn real_index(repo: &Path) -> Vec<u8> {
    tokio::fs::read(repo.join(".git").join("index"))
        .await
        .expect("read real index")
}

/// Paths staged in the temp index, as the model would see them.
async fn temp_staged(temp: &TempIndex) -> Vec<String> {
    temp.staged_paths().await.expect("staged paths")
}

#[tokio::test]
async fn preparing_never_changes_the_real_index() {
    let repo = init_repo().await;
    write(&repo, "README.md", b"changed\n").await;
    write(&repo, "new.rs", b"fn main() {}\n").await;
    write(&repo, ".env", b"TOKEN=abc\n").await;
    let before = real_index(&repo).await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    temp.prepare(MAX_DIFF_BYTES).await.expect("prepare");

    assert_eq!(real_index(&repo).await, before);
    let status = git_raw(&repo, &["diff", "--cached", "--name-only"], None).await;
    assert_eq!(status.stdout.trim(), "", "nothing is staged for real");
}

#[tokio::test]
async fn with_nothing_staged_everything_is_added_but_secrets() {
    let repo = init_repo().await;
    write(&repo, "README.md", b"changed\n").await;
    write(&repo, "src/new.rs", b"fn main() {}\n").await;
    write(&repo, ".env", b"TOKEN=abc\n").await;
    write(&repo, "config/id_rsa", b"-----BEGIN-----\n").await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    let prepared = temp.prepare(MAX_DIFF_BYTES).await.expect("prepare");

    assert_eq!(prepared.skipped, [".env", "config/id_rsa"]);
    assert!(!prepared.truncated);
    assert!(prepared.bytes_sent > 0);
    assert_eq!(temp_staged(&temp).await, ["README.md", "src/new.rs"]);
}

#[tokio::test]
async fn a_staged_selection_is_kept_and_unstaged_files_stay_out() {
    let repo = init_repo().await;
    write(&repo, "README.md", b"changed\n").await;
    write(&repo, "other.rs", b"x\n").await;
    run_git(&repo, &["add", "README.md"]).await;
    let before = real_index(&repo).await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    let prepared = temp.prepare(MAX_DIFF_BYTES).await.expect("prepare");

    assert!(prepared.skipped.is_empty());
    assert_eq!(temp_staged(&temp).await, ["README.md"]);
    assert_eq!(real_index(&repo).await, before);
}

#[tokio::test]
async fn a_modified_tracked_secret_is_unstaged_not_staged_as_a_deletion() {
    let repo = init_repo().await;
    write(&repo, ".env", b"A=1\n").await;
    run_git(&repo, &["add", ".env"]).await;
    run_git(&repo, &["commit", "-q", "-m", "env"]).await;
    write(&repo, ".env", b"A=2\n").await;
    write(&repo, "README.md", b"changed\n").await;
    run_git(&repo, &["add", ".env", "README.md"]).await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    let prepared = temp.prepare(MAX_DIFF_BYTES).await.expect("prepare");

    assert_eq!(prepared.skipped, [".env"]);
    assert_eq!(temp_staged(&temp).await, ["README.md"]);
}

#[tokio::test]
async fn binary_files_are_withheld() {
    let repo = init_repo().await;
    write(&repo, "logo.bin", &[0, 1, 2, 0, 255, 0]).await;
    write(&repo, "notes.txt", b"hello\n").await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    temp.prepare(MAX_DIFF_BYTES).await.expect("prepare");

    assert_eq!(temp_staged(&temp).await, ["notes.txt"]);
}

#[tokio::test]
async fn only_secrets_and_binaries_leave_nothing_to_describe() {
    let repo = init_repo().await;
    write(&repo, ".env", b"A=1\n").await;
    write(&repo, "logo.bin", &[0, 1, 2, 0]).await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    let result = temp.prepare(MAX_DIFF_BYTES).await;

    assert!(matches!(result, Err(PrepareError::NothingToDescribe)));
}

#[tokio::test]
async fn a_big_diff_drops_the_biggest_file_first_and_reports_truncation() {
    let repo = init_repo().await;
    write(&repo, "small.txt", b"tiny\n").await;
    write(&repo, "big.txt", "line of text\n".repeat(400).as_bytes()).await;

    let temp = TempIndex::create(&repo).await.expect("temp index");
    let prepared = temp.prepare(1_000).await.expect("prepare");

    assert!(prepared.truncated);
    assert!(prepared.bytes_sent <= 1_000);
    assert_eq!(temp_staged(&temp).await, ["small.txt"]);
}

#[tokio::test]
async fn the_temp_index_file_is_gone_after_drop() {
    let repo = init_repo().await;
    let temp = TempIndex::create(&repo).await.expect("temp index");
    let file = temp.index_file().to_path_buf();
    assert!(file.exists());

    drop(temp);

    assert!(!file.exists());
}

#[test]
fn per_file_sizes_split_on_section_headers_only() {
    let diff = "diff --git a/a b/a\n+diff --git inside text\n+x\ndiff --git a/b b/b\n+y\n";
    let sizes = per_file_sizes(diff);
    assert_eq!(sizes.len(), 2);
    assert_eq!(sizes.iter().sum::<usize>(), diff.len());
}
