use super::*;
use crate::git::test_support::{init_repo, run_git};

async fn exclude_text(repo: &Path) -> String {
    tokio::fs::read_to_string(repo.join(".git").join("info").join("exclude"))
        .await
        .unwrap_or_default()
}

#[tokio::test]
async fn the_line_is_added_once_and_a_second_call_changes_nothing() {
    let repo = init_repo().await;
    ensure(&repo).await.unwrap();
    let first = exclude_text(&repo).await;
    ensure(&repo).await.unwrap();
    assert_eq!(exclude_text(&repo).await, first);
    assert_eq!(first.lines().filter(|l| *l == ".omp/mcp.json").count(), 1);
}

#[tokio::test]
async fn other_lines_stay_in_order_and_a_missing_newline_is_added() {
    let repo = init_repo().await;
    let file = repo.join(".git").join("info").join("exclude");
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    tokio::fs::write(&file, "# keep\nb.log\na.log")
        .await
        .unwrap();
    ensure(&repo).await.unwrap();
    assert_eq!(
        exclude_text(&repo).await,
        "# keep\nb.log\na.log\n.omp/mcp.json\n"
    );
}

#[tokio::test]
async fn an_existing_line_is_not_duplicated() {
    let repo = init_repo().await;
    let file = repo.join(".git").join("info").join("exclude");
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    tokio::fs::write(&file, "/.omp/mcp.json\n").await.unwrap();
    ensure(&repo).await.unwrap();
    assert_eq!(exclude_text(&repo).await, "/.omp/mcp.json\n");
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
    let status = crate::git::git::git_raw(&linked, &["status", "--porcelain"], None).await;
    assert_eq!(status.stdout.trim(), "");
}

#[tokio::test]
async fn outside_a_repository_it_fails_with_a_plain_notice() {
    let dir = tempfile::tempdir().unwrap();
    let err = ensure(dir.path()).await.unwrap_err();
    assert!(err.contains(".omp/mcp.json"));
}
