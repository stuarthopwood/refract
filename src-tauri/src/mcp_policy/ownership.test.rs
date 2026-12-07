use super::*;
use crate::git::test_support::{init_repo, run_git};

async fn target() -> (Target, tempfile::TempDir) {
    let repo = init_repo().await;
    let records = tempfile::tempdir().unwrap();
    let target = Target {
        worktree: repo,
        record_dir: records.path().join("s-1"),
    };
    (target, records)
}

async fn put(target: &Target, body: &str) {
    let file = target.policy_file();
    tokio::fs::create_dir_all(file.parent().unwrap())
        .await
        .unwrap();
    tokio::fs::write(file, body).await.unwrap();
}

#[tokio::test]
async fn no_file_is_absent() {
    let (target, _keep) = target().await;
    assert_eq!(check(&target).await.unwrap(), Ownership::Absent);
}

#[tokio::test]
async fn a_tracked_file_belongs_to_the_repository() {
    let (target, _keep) = target().await;
    put(&target, "{}").await;
    run_git(&target.worktree, &["add", "-f", ".omp/mcp.json"]).await;
    assert_eq!(check(&target).await.unwrap(), Ownership::Repository);
}

#[tokio::test]
async fn a_hand_written_untracked_file_belongs_to_the_session_and_is_left_alone() {
    let (target, _keep) = target().await;
    put(&target, "{\"mine\": true}").await;
    assert_eq!(check(&target).await.unwrap(), Ownership::Session);
    assert_eq!(
        tokio::fs::read_to_string(target.policy_file())
            .await
            .unwrap(),
        "{\"mine\": true}"
    );
}

#[tokio::test]
async fn a_file_matching_the_recorded_hash_is_ours_until_it_is_edited() {
    let (target, _keep) = target().await;
    put(&target, "{\"ours\": 1}").await;
    record_written(&target).await.unwrap();
    assert_eq!(check(&target).await.unwrap(), Ownership::Ours);
    put(&target, "{\"ours\": 2}").await;
    assert_eq!(check(&target).await.unwrap(), Ownership::Session);
}

#[tokio::test]
async fn forgetting_the_record_makes_the_file_the_sessions() {
    let (target, _keep) = target().await;
    put(&target, "{}").await;
    record_written(&target).await.unwrap();
    forget_record(&target).await;
    assert_eq!(disk_ownership(&target).await, Ownership::Session);
}

#[tokio::test]
async fn outside_a_repository_git_failing_is_an_error_not_a_guess() {
    let dir = tempfile::tempdir().unwrap();
    let target = Target {
        worktree: dir.path().to_path_buf(),
        record_dir: dir.path().join("r"),
    };
    assert!(check(&target).await.is_err());
}

#[test]
fn for_session_refuses_an_id_that_is_not_plain() {
    let data = Path::new("data");
    assert!(Target::for_session(Path::new("w"), data, "s-1").is_some());
    assert!(Target::for_session(Path::new("w"), data, "../x").is_none());
}
