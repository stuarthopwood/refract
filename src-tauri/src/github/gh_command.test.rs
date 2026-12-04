// What an untrusted Project's `gh` child is configured with; the built `Command` is inspected, so
// nothing is spawned and no network is touched.

use super::*;
use crate::git::test_support::{command_env, config_env_pairs};

fn built(trust: RepoTrust) -> Command {
    build(Path::new("gh"), Path::new("."), &["pr", "list"], trust)
}

#[test]
fn an_untrusted_run_sets_the_git_hardening_in_the_child_environment() {
    let env = command_env(&built(RepoTrust::Untrusted));

    assert_eq!(env["GIT_ASKPASS"].as_deref(), Some(""));
    assert!(env.contains_key("GIT_CONFIG_COUNT"));
    let pairs = config_env_pairs(&env);
    assert!(pairs
        .iter()
        .any(|(_, k, v)| k == "credential.helper" && v.is_empty()));
    assert!(pairs.iter().any(|(_, k, _)| k == "core.hooksPath"));
}

#[test]
fn a_trusted_run_leaves_the_child_environment_alone() {
    assert!(command_env(&built(RepoTrust::Trusted)).is_empty());
}

#[test]
fn the_arguments_and_working_folder_are_passed_through_either_way() {
    for trust in [RepoTrust::Trusted, RepoTrust::Untrusted] {
        let command = build(
            Path::new("gh"),
            Path::new("repo"),
            &["pr", "view", "7"],
            trust,
        );
        let std = command.as_std();
        let args: Vec<_> = std.get_args().collect();
        assert_eq!(args, ["pr", "view", "7"]);
        assert_eq!(std.get_current_dir(), Some(Path::new("repo")));
    }
}
