// A Session delete keeps the blobs saved for it (#431, FR-045), split from `sessions_lifecycle_tests.rs`
// for the 600-line cap.

use super::tests::{
    make_repository, make_session, make_state, temp_registry_dir, wait_until_settled,
};
use super::*;
use crate::git::test_support::init_repo;
use crate::omp::blob_store::save_blob_in;

fn png_bytes() -> Vec<u8> {
    let mut bytes = vec![0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    bytes.extend_from_slice(&[0, 0, 0, 13]);
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&4u32.to_be_bytes());
    bytes.extend_from_slice(&3u32.to_be_bytes());
    bytes
}

// The store is shared by hash across Sessions and with OMP's own copy, so removing a Session must
// never remove a blob. The store sits in the data folder here so the removal runs right beside it.
#[tokio::test]
async fn sessions_delete_leaves_a_saved_blob_file_in_place() {
    let dir = temp_registry_dir("delete-keeps-blob");
    let state = make_state(&dir).await;
    let repo = init_repo().await;
    state
        .registry
        .lock()
        .await
        .add_repository(make_repository("repo-1", &repo.to_string_lossy()))
        .await
        .expect("add_repository");
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let session = make_session(
        "session-keeps-blob",
        "repo-1",
        &added.worktree_path.to_string_lossy(),
        &added.branch,
    );
    state
        .registry
        .lock()
        .await
        .add_session(session.clone())
        .await
        .expect("add_session");
    let blob = save_blob_in(&dir.join("blobs"), &png_bytes()).expect("save the blob");

    let args = super::shown_counts::confirmed_delete_args(&state, &session.id).await;
    sessions_delete(state.clone(), args)
        .await
        .expect("delete must succeed");
    wait_until_settled(&session.id).await;

    assert!(state
        .registry
        .lock()
        .await
        .get_session(&session.id)
        .is_none());
    assert!(blob.is_file(), "the saved blob must survive the delete");
}
