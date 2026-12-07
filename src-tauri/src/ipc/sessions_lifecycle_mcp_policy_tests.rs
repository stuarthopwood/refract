// Tests for how `sessions_delete` treats `<worktree>/.omp/mcp.json` (#2155), split from
// `sessions_lifecycle_tests.rs` for the 600-line cap.

use std::path::{Path, PathBuf};

use super::tests::{
    make_repository, make_session, make_state, temp_registry_dir, wait_until_settled,
};
use super::*;
use crate::git::test_support::{init_repo, run_git};
use crate::mcp_policy::{McpPolicy, ServerPolicy, Target};

struct Fixture {
    state: AppState,
    dir: PathBuf,
    repo: PathBuf,
    worktree: PathBuf,
    record: PathBuf,
    id: String,
}

impl Fixture {
    fn policy_file(&self) -> PathBuf {
        self.worktree.join(".omp").join("mcp.json")
    }

    async fn delete(&self) {
        let args = super::shown_counts::confirmed_delete_args(&self.state, &self.id).await;
        sessions_delete(self.state.clone(), args)
            .await
            .expect("delete must succeed");
        wait_until_settled(&self.id).await;
    }

    /// Removes the worktree (unlocking it first) and every scratch folder this test made.
    async fn tidy(self) {
        if self.worktree.exists() {
            let wt = self.worktree.to_string_lossy().into_owned();
            let _ = tokio::process::Command::new("git")
                .args(["worktree", "unlock", &wt])
                .envs(crate::test_scratch::GIT_ISOLATION_ENV)
                .current_dir(&self.repo)
                .status()
                .await;
            run_git(&self.repo, &["worktree", "remove", "--force", &wt]).await;
        }
        for path in [&self.dir, &self.repo] {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

/// Applies a policy to a fresh Session's worktree. `repo_file` is committed to the repository
/// first, so the worktree carries it as a tracked file.
async fn apply_policy(label: &str, repo_file: Option<&str>) -> Fixture {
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
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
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
    Fixture {
        state,
        dir,
        repo,
        worktree: added.worktree_path,
        record,
        id,
    }
}

/// Git refuses to remove a locked worktree, so the delete stops after `cleanup` and the files
/// that `cleanup` touched can still be read.
async fn lock_worktree(repo: &Path, worktree: &Path) {
    run_git(repo, &["worktree", "lock", &worktree.to_string_lossy()]).await;
}

#[tokio::test]
async fn cleanup_runs_before_the_worktree_is_removed() {
    let f = apply_policy("mcp-order", None).await;
    assert!(f.policy_file().exists() && f.record.exists());
    lock_worktree(&f.repo, &f.worktree).await;

    f.delete().await;

    // The removal was refused, so the worktree is still there; only `cleanup` can have taken
    // the file and the record away.
    assert!(f.worktree.exists());
    assert!(!f.policy_file().exists());
    assert!(!f.record.exists());
    f.tidy().await;
}

#[tokio::test]
async fn sessions_delete_removes_the_file_refract_wrote_and_its_hash_record() {
    let f = apply_policy("mcp-ours", None).await;
    f.delete().await;
    assert!(!f.worktree.exists());
    assert!(!f.record.exists());
    f.tidy().await;
}

#[tokio::test]
async fn sessions_delete_leaves_a_tracked_file_inside_the_worktree_alone() {
    let f = apply_policy("mcp-repo-owned", Some("{\"repo\":1}")).await;
    lock_worktree(&f.repo, &f.worktree).await;

    f.delete().await;

    // The delete was refused after `cleanup`, so the worktree's copy shows what it left.
    assert_eq!(
        std::fs::read_to_string(f.policy_file()).unwrap(),
        "{\"repo\":1}"
    );
    assert_eq!(
        std::fs::read_to_string(f.repo.join(".omp").join("mcp.json")).unwrap(),
        "{\"repo\":1}"
    );
    f.tidy().await;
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
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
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

    let args = super::shown_counts::confirmed_delete_args(&state, "session-mcp-none").await;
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
    for path in [&dir, &repo] {
        let _ = std::fs::remove_dir_all(path);
    }
}
