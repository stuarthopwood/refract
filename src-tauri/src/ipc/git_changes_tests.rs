// Tests for `git_changes.rs`: the `gitChanges.discard` argument checks, which run before any disk access.

use super::*;

fn rejected(args: Vec<Value>) -> IpcError {
    parse_discard_args(&args).unwrap_err()
}

#[test]
fn each_discardable_group_parses_with_its_paths() {
    for (name, group) in [
        ("changes", DiscardGroup::Changes),
        ("staged", DiscardGroup::Staged),
        ("untracked", DiscardGroup::Untracked),
    ] {
        let parsed =
            parse_discard_args(&[json!("s1"), json!(name), json!(["a.txt", "dir/b.txt"])]).unwrap();

        assert_eq!(
            parsed,
            (
                "s1".to_string(),
                group,
                vec!["a.txt".to_string(), "dir/b.txt".to_string()]
            )
        );
    }
}

#[test]
fn conflicts_and_unknown_groups_are_refused() {
    for group in ["conflicts", "Changes", "", "all"] {
        let err = rejected(vec![json!("s1"), json!(group), json!(["a.txt"])]);

        assert_eq!(err.code, "invalid-argument", "{group:?}");
        assert!(err.message.contains("group must be"), "{group:?}");
    }
}

#[test]
fn an_oversized_group_is_refused_before_it_is_matched() {
    let err = rejected(vec![
        json!("s1"),
        json!("c".repeat(MAX_GROUP_LENGTH + 1)),
        json!([]),
    ]);

    assert_eq!(err.code, "invalid-argument");
    assert!(err.message.contains("oversized group"));
}

#[test]
fn an_oversized_session_id_is_refused() {
    let err = rejected(vec![
        json!("s".repeat(MAX_SESSION_ID_LENGTH + 1)),
        json!("changes"),
        json!([]),
    ]);

    assert!(err.message.contains("oversized sessionId"));
}

#[test]
fn wrongly_typed_arguments_are_refused() {
    for args in [
        vec![],
        vec![json!(1), json!("changes"), json!([])],
        vec![json!("s1"), json!(2), json!([])],
        vec![json!("s1"), json!("changes")],
        vec![json!("s1"), json!("changes"), json!("a.txt")],
        vec![json!("s1"), json!("changes"), json!(["a.txt", 3])],
    ] {
        let err = rejected(args.clone());

        assert_eq!(err.code, "invalid-argument", "{args:?}");
    }
}

#[test]
fn too_many_or_oversized_paths_are_refused() {
    let many: Vec<Value> = (0..=MAX_PATHS_PER_CALL)
        .map(|i| json!(format!("f{i}")))
        .collect();
    let err = rejected(vec![json!("s1"), json!("untracked"), Value::Array(many)]);
    assert!(err.message.contains("too many paths"));

    let long = "p".repeat(MAX_PATH_LENGTH + 1);
    let err = rejected(vec![json!("s1"), json!("untracked"), json!([long])]);
    assert!(err.message.contains("oversized path"));
}

#[test]
fn the_commit_message_command_runs_only_where_project_config_may_load() {
    assert!(require_project_config_trusted(true).is_ok());

    let err = require_project_config_trusted(false).unwrap_err();

    assert_eq!(err.code, "untrusted-project");
}

#[tokio::test]
async fn generating_a_commit_message_is_refused_for_a_session_in_an_untrusted_project() {
    let state =
        crate::ipc::list_test_support::state_with_projects("commit-msg-untrusted", &[("r1", "")])
            .await;
    state
        .settings
        .lock()
        .await
        .set_ai_commit_message(true)
        .await
        .unwrap();
    let session: crate::store::registry::Session = serde_json::from_value(json!({
        "id": "s1", "repositoryId": "r1", "name": "n", "branch": "b", "baseBranch": "main",
        "worktreePath": "C:/wt/b", "sessionDir": null, "currentConversation": null,
        "lastMessageCount": null, "createdAt": "x", "lastActivityAt": "x",
        "archivedAt": null, "branchUntrusted": false,
    }))
    .unwrap();
    state
        .registry
        .lock()
        .await
        .add_session(session)
        .await
        .unwrap();

    let err = git_changes_generate_commit_message(state, vec![json!("s1")])
        .await
        .unwrap_err();

    assert_eq!(err.code, "untrusted-project");
}

/// A state holding Session `s1` whose worktree path does not exist, so every status read is unavailable.
async fn state_with_missing_worktree() -> AppState {
    let state = crate::ipc::list_test_support::state_with_projects(
        "changes-missing-worktree",
        &[("r1", "")],
    )
    .await;
    let missing =
        crate::test_scratch::path(format!("refract-no-worktree-{}", uuid::Uuid::new_v4()));
    let session: crate::store::registry::Session = serde_json::from_value(json!({
        "id": "s1", "repositoryId": "r1", "name": "n", "branch": "b", "baseBranch": "main",
        "worktreePath": missing, "sessionDir": null, "currentConversation": null,
        "lastMessageCount": null, "createdAt": "x", "lastActivityAt": "x",
        "archivedAt": null, "branchUntrusted": false,
    }))
    .unwrap();
    state
        .registry
        .lock()
        .await
        .add_session(session)
        .await
        .unwrap();
    state
}

#[tokio::test]
async fn stage_all_and_unstage_all_fail_when_the_status_cannot_be_read() {
    let state = state_with_missing_worktree().await;
    let expected = status_unreadable();

    let stage = git_changes_stage_all(state.clone(), vec![json!("s1"), json!("changes")])
        .await
        .unwrap_err();
    let unstage = git_changes_unstage_all(state, vec![json!("s1")])
        .await
        .unwrap_err();

    for err in [stage, unstage] {
        assert_eq!(err.code, expected.code);
        assert_eq!(err.message, expected.message);
        assert!(err
            .message
            .contains("Couldn't read this worktree's Git status"));
    }
}

#[tokio::test]
async fn listing_changes_for_an_unreadable_worktree_gives_a_null_snapshot() {
    let state = state_with_missing_worktree().await;

    let listed = git_changes_list(state, vec![json!("s1")]).await.unwrap();

    assert_eq!(listed, json!({ "snapshot": null }));
}
