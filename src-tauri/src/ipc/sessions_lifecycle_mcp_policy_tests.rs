// Tests for how `sessions_delete` treats `<worktree>/.omp/mcp.json` (#2155), split from
// `sessions_lifecycle_tests.rs` for the 600-line cap.

use super::tests::{
    make_repository, make_session, make_state, temp_registry_dir, wait_until_settled,
};
use super::*;
use crate::git::test_support::{init_repo, run_git};
use crate::mcp_policy::{McpPolicy, ServerPolicy, Target};

struct Deleted {
    repo: std::path::PathBuf,
    worktree: std::path::PathBuf,
    record: std::path::PathBuf,
}

/// Applies a policy to a fresh Session's worktree, then deletes the Session. `repo_file` is
/// committed to the repository first, so the worktree carries it as a tracked file.
async fn delete_after_apply(label: &str, repo_file: Option<&str>) -> Deleted {
    let dir = temp_registry_dir(label);
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    if let Some(text) = repo_file {
        std::fs::create_dir_all(repo.join(".omp")).unwrap();
        std::fs::write(repo.join(".omp").join("mcp.json"), text).unwrap();
        run_git(&repo, &["add", "-f", ".omp/mcp.json"]).await;
        run_git(&repo, &["commit", "-q", "-m", "policy"]).await;
    }
    let mut store = state.registry.lock().await;
    store
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added = add_worktree_with_generated_name(&repo, "main")
        .await
        .expect("create worktree");
    let id = format!("session-{label}");
    let session = make_session(
        &id,
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    store
        .add_session(session.clone())
        .await
        .expect("add_session");
    drop(store);

    let policy = McpPolicy {
        servers: [(
            "a".to_string(),
            ServerPolicy {
                enabled: Some(false),
                instructions: None,
            },
        )]
        .into(),
    };
    let outcome =
        crate::mcp_policy::apply_for_launch(&session, &added.worktree_path, &dir, None, &policy)
            .await;
    let record = Target::for_session(&added.worktree_path, &dir, &id)
        .expect("a plain id")
        .record_dir
        .join("mcp-policy.hash");
    assert_eq!(
        record.exists(),
        repo_file.is_none(),
        "only a file Refract wrote has a hash record, got {outcome:?}"
    );
    let args = vec![
        Value::String(id.clone()),
        serde_json::json!({ "confirmed": true }),
    ];
    sessions_delete(state, args)
        .await
        .expect("delete must succeed");
    wait_until_settled(&id).await;
    Deleted {
        repo,
        worktree: added.worktree_path,
        record,
    }
}

#[tokio::test]
async fn sessions_delete_removes_the_file_refract_wrote_and_its_hash_record() {
    let gone = delete_after_apply("mcp-ours", None).await;
    assert!(!gone.worktree.join(".omp").join("mcp.json").exists());
    assert!(!gone.record.exists());
}

#[tokio::test]
async fn sessions_delete_leaves_a_repository_owned_file_alone() {
    let gone = delete_after_apply("mcp-repo-owned", Some("{\"repo\":1}")).await;
    let kept = std::fs::read_to_string(gone.repo.join(".omp").join("mcp.json")).unwrap();
    assert_eq!(kept, "{\"repo\":1}");
    assert!(!gone.worktree.exists());
}

#[tokio::test]
async fn sessions_delete_with_no_policy_file_deletes_as_before() {
    let dir = temp_registry_dir("mcp-none");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    let mut store = state.registry.lock().await;
    store
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added = add_worktree_with_generated_name(&repo, "main")
        .await
        .expect("create worktree");
    let session = make_session(
        "session-mcp-none",
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    store.add_session(session).await.expect("add_session");
    drop(store);

    let args = vec![
        Value::String("session-mcp-none".into()),
        serde_json::json!({ "confirmed": true }),
    ];
    sessions_delete(state.clone(), args)
        .await
        .expect("delete must succeed");
    wait_until_settled("session-mcp-none").await;
    assert!(!added.worktree_path.exists());
    assert!(state
        .registry
        .lock()
        .await
        .get_session("session-mcp-none")
        .is_none());
}
