use super::*;
use crate::git::test_support::{init_repo, run_git};
use crate::mcp_policy::model::ServerPolicy;
use crate::mcp_policy::render::{ALLOWLIST_REASON, PROJECT_CONFIG_OFF_REASON};
use serde_json::json;

const SECRET: &str = "s3cr3t-token-value";

struct Fx {
    target: Target,
    _records: tempfile::TempDir,
}

async fn fx() -> Fx {
    let records = tempfile::tempdir().unwrap();
    Fx {
        target: Target {
            worktree: init_repo().await,
            record_dir: records.path().join("s-1"),
        },
        _records: records,
    }
}

fn policy(entries: &[(&str, Option<bool>, Option<bool>)]) -> McpPolicy {
    McpPolicy {
        servers: entries
            .iter()
            .map(|(n, e, i)| {
                (
                    n.to_string(),
                    ServerPolicy {
                        enabled: *e,
                        instructions: *i,
                    },
                )
            })
            .collect(),
    }
}

fn user() -> UserServers {
    let mut user = UserServers {
        project_config_enabled: true,
        ..UserServers::default()
    };
    user.servers.insert(
        "a".into(),
        json!({"command": "run-a", "env": {"TOKEN": SECRET}}),
    );
    user.servers.insert("b".into(), json!({"url": "https://b"}));
    user
}

async fn file_text(target: &Target) -> Option<String> {
    tokio::fs::read_to_string(target.policy_file()).await.ok()
}

#[tokio::test]
async fn a_disabled_server_is_written_excluded_and_recorded() {
    let fx = fx().await;
    let outcome = apply(&fx.target, &policy(&[("b", Some(false), None)]), &user()).await;
    assert_eq!(outcome, Outcome::Applied);
    let written: serde_json::Value =
        serde_json::from_str(&file_text(&fx.target).await.unwrap()).unwrap();
    assert_eq!(written["mcpServers"]["b"]["enabled"], json!(false));
    assert!(written["mcpServers"]["b"]["command"].is_string());
    assert!(written.get("disabledServers").is_none() && written.get("enabledServers").is_none());
    let status =
        crate::git::git::git_raw(&fx.target.worktree, &["status", "--porcelain"], None).await;
    assert_eq!(status.stdout.trim(), "", "the file is excluded");
    assert_eq!(ownership::disk_ownership(&fx.target).await, Ownership::Ours);
}

#[tokio::test]
async fn an_instructions_off_server_keeps_its_env_in_the_file_only() {
    let fx = fx().await;
    apply(&fx.target, &policy(&[("a", None, Some(false))]), &user()).await;
    let text = file_text(&fx.target).await.unwrap();
    assert!(text.contains(SECRET) && text.contains("\"instructions\": false"));
}

#[tokio::test]
async fn our_own_file_is_rewritten_and_removed_when_the_policy_changes_nothing() {
    let fx = fx().await;
    apply(&fx.target, &policy(&[("b", Some(false), None)]), &user()).await;
    let again = apply(&fx.target, &policy(&[("a", Some(false), None)]), &user()).await;
    assert_eq!(again, Outcome::Applied);
    assert!(file_text(&fx.target).await.unwrap().contains("\"a\""));

    let cleared = apply(&fx.target, &McpPolicy::default(), &user()).await;
    assert_eq!(cleared, Outcome::Applied);
    assert!(file_text(&fx.target).await.is_none());
}

#[tokio::test]
async fn a_policy_that_changes_nothing_writes_no_file() {
    let fx = fx().await;
    let outcome = apply(&fx.target, &policy(&[("a", Some(true), None)]), &user()).await;
    assert_eq!(outcome, Outcome::Unchanged);
    assert!(file_text(&fx.target).await.is_none());
}

#[tokio::test]
async fn an_allowlist_naming_every_wanted_server_makes_the_policy_unavailable() {
    let fx = fx().await;
    let mut user = user();
    user.allowlist.insert("b".into());
    let outcome = apply(&fx.target, &policy(&[("b", Some(false), None)]), &user).await;
    assert_eq!(outcome, Outcome::Unavailable(ALLOWLIST_REASON));
    assert!(file_text(&fx.target).await.is_none());
}

#[tokio::test]
async fn an_allowlist_blocks_only_the_servers_it_names() {
    let fx = fx().await;
    let mut user = user();
    user.allowlist.insert("a".into());
    let both = policy(&[("a", Some(false), None), ("b", Some(false), None)]);
    assert_eq!(apply(&fx.target, &both, &user).await, Outcome::Applied);
    let written: serde_json::Value =
        serde_json::from_str(&file_text(&fx.target).await.unwrap()).unwrap();
    assert!(written["mcpServers"].get("a").is_none());
    assert_eq!(written["mcpServers"]["b"]["enabled"], json!(false));
}

#[tokio::test]
async fn project_config_off_makes_the_policy_unavailable() {
    let fx = fx().await;
    let mut user = user();
    user.project_config_enabled = false;
    let outcome = apply(&fx.target, &policy(&[("b", Some(false), None)]), &user).await;
    assert_eq!(outcome, Outcome::Unavailable(PROJECT_CONFIG_OFF_REASON));
    assert!(file_text(&fx.target).await.is_none());
}

#[tokio::test]
async fn an_unavailable_policy_removes_our_stale_file_for_both_reasons() {
    for project_config_off in [false, true] {
        let fx = fx().await;
        let wanted = policy(&[("b", Some(false), None)]);
        assert_eq!(apply(&fx.target, &wanted, &user()).await, Outcome::Applied);

        let mut blocked = user();
        let reason = if project_config_off {
            blocked.project_config_enabled = false;
            PROJECT_CONFIG_OFF_REASON
        } else {
            blocked.allowlist.insert("b".into());
            ALLOWLIST_REASON
        };
        assert_eq!(
            apply(&fx.target, &wanted, &blocked).await,
            Outcome::Unavailable(reason)
        );
        assert!(file_text(&fx.target).await.is_none(), "stale file removed");
        assert!(!fx.target.record_dir.join("mcp-policy.hash").exists());
    }
}

#[tokio::test]
async fn an_unavailable_policy_never_removes_a_repository_or_hand_written_file() {
    let fx = fx().await;
    let mut blocked = user();
    blocked.allowlist.insert("b".into());
    let wanted = policy(&[("b", Some(false), None)]);
    tokio::fs::create_dir_all(fx.target.worktree.join(".omp"))
        .await
        .unwrap();
    tokio::fs::write(fx.target.policy_file(), "{\"own\":1}")
        .await
        .unwrap();
    assert_eq!(
        apply(&fx.target, &wanted, &blocked).await,
        Outcome::Unavailable(ALLOWLIST_REASON)
    );
    assert_eq!(file_text(&fx.target).await.unwrap(), "{\"own\":1}");

    // A tracked file whose bytes match a recorded hash is still the repository's.
    run_git(&fx.target.worktree, &["add", "-f", ".omp/mcp.json"]).await;
    ownership::record_written(&fx.target).await.unwrap();
    assert_eq!(
        apply(&fx.target, &wanted, &blocked).await,
        Outcome::Unavailable(ALLOWLIST_REASON)
    );
    assert_eq!(file_text(&fx.target).await.unwrap(), "{\"own\":1}");
}

#[tokio::test]
async fn a_failed_file_write_is_reported_without_values_and_leaves_no_record() {
    let fx = fx().await;
    // A regular file where `.omp` goes makes the write fail after the exclude succeeded.
    tokio::fs::write(fx.target.worktree.join(".omp"), "x")
        .await
        .unwrap();
    let value = json!({ "mcpServers": { "a": { "env": { "TOKEN": SECRET } } } });
    let outcome = write(&fx.target, &value).await;
    assert_eq!(
        outcome,
        Outcome::Failed("Could not write .omp/mcp.json".into())
    );
    assert!(!format!("{outcome:?}").contains(SECRET));
    assert!(!fx.target.record_dir.join("mcp-policy.hash").exists());
}

#[tokio::test]
async fn a_failed_record_write_takes_the_file_back_out() {
    let fx = fx().await;
    // A regular file where the record folder goes makes only the record write fail.
    tokio::fs::write(&fx.target.record_dir, "x").await.unwrap();
    let value = json!({ "mcpServers": { "b": { "enabled": false, "command": "x" } } });
    let outcome = write(&fx.target, &value).await;
    assert_eq!(
        outcome,
        Outcome::Failed("Could not record the hash of .omp/mcp.json".into())
    );
    assert!(
        file_text(&fx.target).await.is_none(),
        "the file was removed"
    );
}

#[tokio::test]
async fn a_corrupt_hash_record_reads_as_the_sessions_own_file() {
    let fx = fx().await;
    apply(&fx.target, &policy(&[("b", Some(false), None)]), &user()).await;
    tokio::fs::write(
        fx.target.record_dir.join("mcp-policy.hash"),
        [0xff, 0xfe, 0x00],
    )
    .await
    .unwrap();
    let before = file_text(&fx.target).await.unwrap();
    let outcome = apply(&fx.target, &policy(&[("a", Some(false), None)]), &user()).await;
    assert_eq!(outcome, Outcome::Unavailable(ownership::SESSION_OWNS));
    assert_eq!(file_text(&fx.target).await.unwrap(), before);
}

#[tokio::test]
async fn a_tracked_file_is_never_touched() {
    let fx = fx().await;
    tokio::fs::create_dir_all(fx.target.worktree.join(".omp"))
        .await
        .unwrap();
    tokio::fs::write(fx.target.policy_file(), "{\"repo\":1}")
        .await
        .unwrap();
    run_git(&fx.target.worktree, &["add", "-f", ".omp/mcp.json"]).await;
    let outcome = apply(&fx.target, &policy(&[("b", Some(false), None)]), &user()).await;
    assert_eq!(outcome, Outcome::Unavailable(ownership::REPOSITORY_OWNS));
    assert_eq!(file_text(&fx.target).await.unwrap(), "{\"repo\":1}");
}

#[tokio::test]
async fn a_hand_written_file_is_left_byte_identical() {
    let fx = fx().await;
    tokio::fs::create_dir_all(fx.target.worktree.join(".omp"))
        .await
        .unwrap();
    tokio::fs::write(fx.target.policy_file(), "{ \"own\" : 1 }")
        .await
        .unwrap();
    let outcome = apply(&fx.target, &policy(&[("b", Some(false), None)]), &user()).await;
    assert_eq!(outcome, Outcome::Unavailable(ownership::SESSION_OWNS));
    assert_eq!(file_text(&fx.target).await.unwrap(), "{ \"own\" : 1 }");
    // A cleared policy must not delete it either.
    apply(&fx.target, &McpPolicy::default(), &user()).await;
    assert_eq!(file_text(&fx.target).await.unwrap(), "{ \"own\" : 1 }");
}

#[tokio::test]
async fn a_failed_exclude_writes_no_file_and_the_notice_holds_no_value() {
    let dir = tempfile::tempdir().unwrap();
    let target = Target {
        worktree: dir.path().to_path_buf(),
        record_dir: dir.path().join("r"),
    };
    let outcome = apply(&target, &policy(&[("a", None, Some(false))]), &user()).await;
    let Outcome::Failed(notice) = &outcome else {
        panic!("expected Failed, got {outcome:?}");
    };
    assert!(!notice.contains(SECRET));
    assert!(!format!("{outcome:?}").contains(SECRET));
    assert!(file_text(&target).await.is_none());
}

#[tokio::test]
async fn cleanup_removes_our_file_and_the_record_but_not_a_hand_written_file() {
    let fx = fx().await;
    apply(&fx.target, &policy(&[("b", Some(false), None)]), &user()).await;
    cleanup(&fx.target).await;
    assert!(file_text(&fx.target).await.is_none());
    assert!(!fx.target.record_dir.join("mcp-policy.hash").exists());

    tokio::fs::write(fx.target.policy_file(), "{\"own\":1}")
        .await
        .unwrap();
    cleanup(&fx.target).await;
    assert_eq!(file_text(&fx.target).await.unwrap(), "{\"own\":1}");
}

#[tokio::test]
async fn cleanup_with_no_policy_file_does_nothing() {
    let fx = fx().await;
    cleanup(&fx.target).await;
    assert!(file_text(&fx.target).await.is_none());
}
