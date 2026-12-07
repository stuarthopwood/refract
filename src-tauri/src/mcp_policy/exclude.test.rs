use super::*;
use crate::git::test_support::{init_repo, run_git};

async fn exclude_text(repo: &Path) -> String {
    tokio::fs::read_to_string(repo.join(".git").join("info").join("exclude"))
        .await
        .unwrap_or_default()
}

fn exclude_path(repo: &Path) -> PathBuf {
    repo.join(".git").join("info").join("exclude")
}

async fn seed_exclude(repo: &Path, text: &str) {
    let file = exclude_path(repo);
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    tokio::fs::write(&file, text).await.unwrap();
}

#[tokio::test]
async fn the_line_is_added_once_and_a_second_call_changes_nothing() {
    let repo = init_repo().await;
    ensure(&repo).await.unwrap();
    let first = exclude_text(&repo).await;
    ensure(&repo).await.unwrap();
    assert_eq!(exclude_text(&repo).await, first);
    assert_eq!(first.lines().filter(|l| *l == ".omp/mcp.json*").count(), 1);
}

#[tokio::test]
async fn other_lines_stay_in_order_and_a_missing_newline_is_added() {
    let repo = init_repo().await;
    seed_exclude(&repo, "# keep\nb.log\na.log").await;
    ensure(&repo).await.unwrap();
    assert_eq!(
        exclude_text(&repo).await,
        "# keep\nb.log\na.log\n.omp/mcp.json*\n"
    );
}

#[tokio::test]
async fn the_wider_line_already_there_is_not_duplicated() {
    let repo = init_repo().await;
    seed_exclude(&repo, "/.omp/mcp.json*\n").await;
    ensure(&repo).await.unwrap();
    assert_eq!(exclude_text(&repo).await, "/.omp/mcp.json*\n");
}

#[tokio::test]
async fn an_exact_line_alone_gets_the_wider_one_beside_it() {
    let repo = init_repo().await;
    seed_exclude(&repo, ".omp/mcp.json\n").await;
    ensure(&repo).await.unwrap();
    assert_eq!(exclude_text(&repo).await, ".omp/mcp.json\n.omp/mcp.json*\n");
}

#[tokio::test]
async fn crlf_lines_are_matched_and_kept() {
    let repo = init_repo().await;
    seed_exclude(&repo, "a.log\r\n.omp/mcp.json*\r\n").await;
    ensure(&repo).await.unwrap();
    assert_eq!(exclude_text(&repo).await, "a.log\r\n.omp/mcp.json*\r\n");
}

#[tokio::test]
async fn a_later_negation_line_fails_closed_without_rewriting_the_file() {
    let repo = init_repo().await;
    let seeded = ".omp/mcp.json*\n!.omp/mcp.json\n";
    seed_exclude(&repo, seeded).await;
    let err = ensure(&repo).await.unwrap_err();
    assert!(err.contains(".omp/mcp.json"));
    assert_eq!(exclude_text(&repo).await, seeded);
}

#[tokio::test]
async fn an_exclude_path_that_is_not_a_plain_file_is_refused() {
    let repo = init_repo().await;
    // `git init` already made the file; swap it for a directory.
    let path = exclude_path(&repo);
    tokio::fs::remove_file(&path).await.unwrap();
    tokio::fs::create_dir_all(&path).await.unwrap();
    assert!(ensure(&repo).await.is_err());
}

#[tokio::test]
async fn a_symlinked_exclude_file_is_refused_and_its_target_untouched() {
    let repo = init_repo().await;
    let elsewhere = tempfile::tempdir().unwrap();
    let target = elsewhere.path().join("real");
    tokio::fs::write(&target, "x\n").await.unwrap();
    let file = exclude_path(&repo);
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    #[cfg(unix)]
    let linked = std::os::unix::fs::symlink(&target, &file);
    #[cfg(windows)]
    let linked = std::os::windows::fs::symlink_file(&target, &file);
    // Windows needs a privilege for links; without it there is nothing to refuse.
    if linked.is_err() {
        eprintln!("skipped: symlink creation not permitted");
        return;
    }
    assert!(ensure(&repo).await.is_err());
    assert_eq!(tokio::fs::read_to_string(&target).await.unwrap(), "x\n");
}

#[tokio::test]
async fn a_linked_worktree_writes_to_the_common_directory_and_stays_clean() {
    let repo = init_repo().await;
    let linked = crate::test_scratch::path(format!("refract-linked-{}", uuid::Uuid::new_v4()));
    run_git(
        &repo,
        &[
            "worktree",
            "add",
            "-q",
            linked.to_str().unwrap(),
            "-b",
            "feat",
        ],
    )
    .await;
    assert!(linked.join(".git").is_file());

    ensure(&linked).await.unwrap();
    assert!(exclude_text(&repo).await.contains(".omp/mcp.json"));

    tokio::fs::create_dir_all(linked.join(".omp"))
        .await
        .unwrap();
    tokio::fs::write(linked.join(".omp").join("mcp.json"), "{}")
        .await
        .unwrap();
    // The atomic write's temp file sits beside the target, so it must be ignored too.
    tokio::fs::write(linked.join(".omp").join("mcp.json.1.2.tmp"), "{}")
        .await
        .unwrap();
    let status = crate::git::git::git_raw(&linked, &["status", "--porcelain"], None).await;
    assert_eq!(status.stdout.trim(), "");
    run_git(
        &repo,
        &["worktree", "remove", "--force", linked.to_str().unwrap()],
    )
    .await;
}

#[tokio::test]
async fn outside_a_repository_it_fails_with_a_plain_notice() {
    let dir = tempfile::tempdir().unwrap();
    let err = ensure(dir.path()).await.unwrap_err();
    assert!(err.contains(".omp/mcp.json"));
}
