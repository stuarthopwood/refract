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
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager: false,
        persona: None,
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

fn disable_instructions(name: &str) -> McpPolicy {
    McpPolicy {
        servers: [(
            name.to_string(),
            ServerPolicy {
                enabled: None,
                instructions: Some(false),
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
async fn a_session_is_judged_by_its_kind_not_by_its_name() {
    let repo = init_repo().await;
    let data = tempfile::tempdir().unwrap();
    let mut renamed_personal = session(SessionKind::Personal);
    renamed_personal.name = "Skippy".into();
    let outcome =
        apply_for_launch(&renamed_personal, &repo, data.path(), None, &disable("a")).await;
    assert_eq!(outcome, Outcome::Unchanged);
    assert!(!repo.join(".omp").join("mcp.json").exists());

    let mut lookalike = session(SessionKind::Project);
    lookalike.name = "Skippy".into();
    let outcome = apply_for_launch(&lookalike, &repo, data.path(), None, &disable("a")).await;
    assert_ne!(outcome, Outcome::Unchanged);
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
async fn a_failure_is_an_error_notice_and_writes_no_file() {
    // Not a repository, so git cannot say who owns the file and nothing is written.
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
    assert_eq!(
        launch_notice(&outcome),
        Some((
            "MCP policy not applied: git could not say whether the repository owns .omp/mcp.json."
                .to_string(),
            "error"
        ))
    );
    assert!(!dir.path().join(".omp").join("mcp.json").exists());
}

fn bound_session(repository_id: &str) -> Session {
    let mut s = session(SessionKind::Project);
    s.repository_id = Some(repository_id.into());
    s.branch = Some("feat".into());
    s.base_branch = Some("main".into());
    s.worktree_path = Some("w".into());
    s
}

fn repository(id: &str, policy: Option<McpPolicy>) -> Repository {
    Repository {
        id: id.into(),
        path: "p".into(),
        name: id.into(),
        default_branch: "main".into(),
        added_at: String::new(),
        color: None,
        mcp_policy: policy,
        restricted_folders: Vec::new(),
        trusted: false,
    }
}

#[test]
fn a_matching_project_override_replaces_the_global_entry_for_its_servers_only() {
    let global = McpPolicy {
        servers: [
            (
                "a".to_string(),
                ServerPolicy {
                    enabled: Some(false),
                    instructions: None,
                },
            ),
            (
                "b".to_string(),
                ServerPolicy {
                    enabled: Some(false),
                    instructions: None,
                },
            ),
        ]
        .into(),
    };
    let repos = [repository("r", Some(disable_instructions("a")))];
    let got = stored_policy(&global, &repos, &bound_session("r"));
    assert_eq!(got.for_server("a").enabled, None);
    assert_eq!(got.for_server("a").instructions, Some(false));
    assert_eq!(got.for_server("b").enabled, Some(false));
}

#[test]
fn without_an_override_an_unknown_repository_or_a_personal_session_the_global_applies() {
    let global = disable("a");
    let repos = [repository("r", None)];
    assert_eq!(stored_policy(&global, &repos, &bound_session("r")), global);
    assert_eq!(
        stored_policy(&global, &repos, &bound_session("other")),
        global
    );
    // An override on another Project does not leak in.
    let others = [repository("other", Some(disable_instructions("a")))];
    assert_eq!(stored_policy(&global, &others, &bound_session("r")), global);
    assert_eq!(
        stored_policy(&global, &others, &session(SessionKind::Personal)),
        global
    );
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
