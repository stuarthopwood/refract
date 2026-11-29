use super::*;
use crate::git::test_support::{init_repo, run_git};
use crate::mcp_policy::model::ServerPolicy;
use crate::store::session_kind::SessionKind;

fn session(kind: SessionKind) -> Session {
    Session {
        id: "s-1".into(),
        kind,
        repository_id: Some("r".into()),
        name: "n".into(),
        branch: None,
        base_branch: None,
        worktree_path: None,
        session_dir: None,
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: String::new(),
        last_activity_at: String::new(),
        archived_at: None,
        hidden_at: None,
        paused_held: None,
        current_turn_subagents: None,
        stopped_on_request_conversation: None,
        stopped_on_request_at_size: None,
        pinned_model: false,
        origin_issue: None,
        parent_session_id: None,
    }
}

fn disable(name: &str) -> McpPolicy {
    McpPolicy {
        servers: [(
            name.to_string(),
            ServerPolicy {
                enabled: Some(false),
                instructions: None,
            },
        )]
        .into(),
    }
}

#[tokio::test]
async fn a_start_and_a_resume_both_write_from_the_users_files_with_the_later_winning() {
    let repo = init_repo().await;
    let data = tempfile::tempdir().unwrap();
    let agent = tempfile::tempdir().unwrap();
    std::fs::write(
        agent.path().join("mcp.json"),
        r#"{"mcpServers":{"a":{"command":"one"}}}"#,
    )
    .unwrap();
    std::fs::write(
        agent.path().join(".mcp.json"),
        r#"{"mcpServers":{"a":{"command":"two"}}}"#,
    )
    .unwrap();
    let policy = McpPolicy {
        servers: [(
            "a".to_string(),
            ServerPolicy {
                enabled: None,
                instructions: Some(false),
            },
        )]
        .into(),
    };
    let s = session(SessionKind::Project);
    for _ in 0..2 {
        let outcome = apply_for_launch(&s, &repo, data.path(), Some(agent.path()), &policy).await;
        assert_eq!(outcome, Outcome::Applied);
        let text = std::fs::read_to_string(repo.join(".omp").join("mcp.json")).unwrap();
        assert!(text.contains("\"two\"") && !text.contains("\"one\""));
    }
}

#[tokio::test]
async fn the_personal_agent_gets_no_file() {
    let repo = init_repo().await;
    let data = tempfile::tempdir().unwrap();
    let outcome = apply_for_launch(
        &session(SessionKind::Personal),
        &repo,
        data.path(),
        None,
        &disable("a"),
    )
    .await;
    assert_eq!(outcome, Outcome::Unchanged);
    assert!(!repo.join(".omp").join("mcp.json").exists());
}

#[tokio::test]
async fn the_default_policy_writes_nothing_and_reads_no_user_file() {
    let repo = init_repo().await;
    let data = tempfile::tempdir().unwrap();
    let outcome = apply_for_launch(
        &session(SessionKind::Project),
        &repo,
        data.path(),
        Some(Path::new("does-not-exist")),
        &McpPolicy::default(),
    )
    .await;
    assert_eq!(outcome, Outcome::Unchanged);
    assert!(!repo.join(".omp").exists());
}

#[tokio::test]
async fn a_failure_is_an_outcome_and_never_a_panic() {
    let dir = tempfile::tempdir().unwrap();
    let outcome = apply_for_launch(
        &session(SessionKind::Project),
        dir.path(),
        dir.path(),
        Some(dir.path()),
        &disable("a"),
    )
    .await;
    assert!(matches!(outcome, Outcome::Failed(_)));
}

#[tokio::test]
async fn a_failed_exclude_starts_without_a_file_and_raises_an_error_notice() {
    let dir = tempfile::tempdir().unwrap();
    let outcome = apply_for_launch(
        &session(SessionKind::Project),
        dir.path(),
        dir.path(),
        Some(dir.path()),
        &disable("a"),
    )
    .await;
    let (text, level) = launch_notice(&outcome).expect("a failure raises a notice");
    assert_eq!(level, "error");
    assert!(text.starts_with("MCP policy not applied: "));
    assert!(!dir.path().join(".omp").join("mcp.json").exists());
}

#[tokio::test]
async fn a_repository_owned_file_is_untouched_and_the_notice_names_the_reason() {
    let repo = init_repo().await;
    let data = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(repo.join(".omp")).unwrap();
    std::fs::write(repo.join(".omp").join("mcp.json"), "{\"repo\":1}").unwrap();
    run_git(&repo, &["add", "-f", ".omp/mcp.json"]).await;
    let s = session(SessionKind::Project);
    // A start and a resume run the same hook, so both are checked.
    for _ in 0..2 {
        let outcome = apply_for_launch(&s, &repo, data.path(), None, &disable("a")).await;
        assert_eq!(
            launch_notice(&outcome),
            Some((
                "MCP policy not applied: This repository owns .omp/mcp.json.".to_string(),
                "info"
            ))
        );
        let text = std::fs::read_to_string(repo.join(".omp").join("mcp.json")).unwrap();
        assert_eq!(text, "{\"repo\":1}");
    }
}

#[test]
fn an_applied_or_unchanged_outcome_raises_no_notice() {
    assert_eq!(launch_notice(&Outcome::Applied), None);
    assert_eq!(launch_notice(&Outcome::Unchanged), None);
}
