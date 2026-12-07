// A repository's own hooks must run for a trusted Project and never for an untrusted one.

use super::*;
use crate::git::test_support::{command_env, config_env_pairs, init_repo, install_marker_hook};

async fn commit_with(trust: RepoTrust, repo: &Path) -> GitRawResult {
    git_raw_for(
        trust,
        repo,
        &["commit", "-q", "--allow-empty", "-m", "probe"],
        &[],
        None,
    )
    .await
}

#[test]
fn the_flag_maps_to_the_trust_decision() {
    assert_eq!(RepoTrust::of(true), RepoTrust::Trusted);
    assert_eq!(RepoTrust::of(false), RepoTrust::Untrusted);
    assert!(RepoTrust::Trusted.is_trusted());
    assert!(!RepoTrust::Untrusted.is_trusted());
}

#[tokio::test]
async fn a_trusted_run_applies_the_repository_hooks() {
    let repo = init_repo().await;
    let marker = install_marker_hook(&repo, "pre-commit").await;

    let result = commit_with(RepoTrust::Trusted, &repo).await;

    assert_eq!(result.code, 0, "{}", result.stderr);
    assert!(marker.exists(), "the pre-commit hook ran");
}

#[tokio::test]
async fn an_untrusted_run_skips_the_repository_hooks_but_still_commits() {
    let repo = init_repo().await;
    let marker = install_marker_hook(&repo, "pre-commit").await;

    let result = commit_with(RepoTrust::Untrusted, &repo).await;

    assert_eq!(result.code, 0, "{}", result.stderr);
    assert!(!marker.exists(), "the pre-commit hook did not run");
}

/// The neutralised settings the review named, each of which would otherwise run a repository-chosen
/// program or prompt.
const NAMED_SETTINGS: [(&str, &str); 6] = [
    ("core.askPass", ""),
    ("core.gitProxy", ""),
    ("credential.helper", ""),
    ("gpg.program", "gpg"),
    ("core.pager", "cat"),
    ("protocol.ext.allow", "never"),
];

fn no_user_env(_: &str) -> Option<OsString> {
    None
}

fn user_env(name: &str) -> Option<OsString> {
    match name {
        "GIT_SSH_COMMAND" => Some("ssh -i /home/me/key".into()),
        "GIT_CONFIG_COUNT" => Some("2".into()),
        _ => None,
    }
}

fn child_env(
    trust: RepoTrust,
    env: EnvLookup,
) -> std::collections::BTreeMap<String, Option<String>> {
    let mut command = Command::new("git");
    apply_child_env_from(&mut command, trust, env);
    command_env(&command)
}

#[test]
fn an_untrusted_run_passes_every_neutralised_setting_as_a_c_argument() {
    let args = config_args(RepoTrust::Untrusted);

    for (key, value) in NAMED_SETTINGS {
        let pair = format!("{key}={value}");
        let at = args.iter().position(|arg| *arg == pair);
        assert!(
            at.is_some_and(|i| i > 0 && args[i - 1] == "-c"),
            "{pair}: {args:?}"
        );
    }
}

#[test]
fn an_untrusted_child_gets_the_same_settings_in_git_config_env() {
    let env = child_env(RepoTrust::Untrusted, &no_user_env);

    let pairs = config_env_pairs(&env);
    for (key, value) in NAMED_SETTINGS {
        assert!(
            pairs.iter().any(|(_, k, v)| k == key && v == value),
            "{key}={value}: {pairs:?}"
        );
    }
    let as_args: Vec<String> = pairs
        .iter()
        .flat_map(|(_, key, value)| ["-c".to_string(), format!("{key}={value}")])
        .collect();
    assert_eq!(as_args, config_args(RepoTrust::Untrusted));
    assert_eq!(
        env["GIT_CONFIG_COUNT"].as_deref(),
        Some(pairs.len().to_string().as_str())
    );
}

#[test]
fn an_untrusted_child_gets_empty_prompt_and_proxy_programs_and_a_batch_mode_ssh() {
    let env = child_env(RepoTrust::Untrusted, &no_user_env);

    assert_eq!(env["GIT_ASKPASS"].as_deref(), Some(""));
    assert_eq!(env["GIT_PROXY_COMMAND"].as_deref(), Some(""));
    assert_eq!(
        env["GIT_SSH_COMMAND"].as_deref(),
        Some("ssh -o BatchMode=yes")
    );
}

#[test]
fn a_trusted_run_adds_nothing_to_the_arguments_or_the_environment() {
    assert!(config_args(RepoTrust::Trusted).is_empty());
    assert!(child_env(RepoTrust::Trusted, &no_user_env).is_empty());
    let mut command = Command::new("git");
    apply_env_from(&mut command, RepoTrust::Trusted, &no_user_env);
    assert!(command_env(&command).is_empty());
}

#[test]
fn a_users_own_ssh_command_is_kept_while_the_rest_is_still_pinned() {
    let env = child_env(RepoTrust::Untrusted, &user_env);

    assert!(!env.contains_key("GIT_SSH_COMMAND"), "{env:?}");
    assert_eq!(env["GIT_PROXY_COMMAND"].as_deref(), Some(""));
}

#[test]
fn the_users_own_git_config_entries_keep_their_slots_and_ours_come_after() {
    let env = child_env(RepoTrust::Untrusted, &user_env);

    let pairs = config_env_pairs(&env);
    let ours = config_args(RepoTrust::Untrusted).len() / 2;
    assert_eq!(pairs.first().map(|(slot, _, _)| *slot), Some(2));
    assert_eq!(
        env["GIT_CONFIG_COUNT"].as_deref(),
        Some((2 + ours).to_string().as_str())
    );
}
