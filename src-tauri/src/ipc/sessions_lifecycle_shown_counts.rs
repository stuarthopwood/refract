// Test helper for `sessions.delete` callers: the arguments the Delete dialog would send. A delete is
// refused unless the counts the developer saw come with it (#657), and a fresh fixture worktree already
// holds commits no remote has, so the tests pass the counts `deleteCheck` reports instead of none.

use std::path::Path;

use serde_json::Value;

use super::{project_binding, AppState};
use crate::git::worktree_delete_check::delete_check_for_session;

pub(super) async fn confirmed_delete_args(state: &AppState, id: &str) -> Vec<Value> {
    let (session, repository) = {
        let registry = state.registry.lock().await;
        let session = registry
            .get_session(id)
            .expect("the Session exists")
            .clone();
        let repository_id = session.repository_id.clone().expect("a Project Session");
        let repository = registry
            .get_repository(&repository_id)
            .expect("the repository exists")
            .clone();
        (session, repository)
    };
    let binding = project_binding(&session).expect("a Project Session");
    let shown = delete_check_for_session(
        Path::new(&repository.path),
        Path::new(binding.worktree_path),
        binding.branch,
    )
    .await
    .expect("the check the dialog runs");
    vec![
        Value::String(id.to_string()),
        serde_json::json!({
            "confirmed": true,
            "confirmedCounts": {
                "uncommittedFiles": shown.uncommitted_files,
                "unpushedCommits": shown.unpushed_commits,
            },
        }),
    ]
}
