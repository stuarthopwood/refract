// `gh issue create` runs git inside the Project's folder, so it gets the untrusted-Project environment.

use std::ffi::OsStr;
use std::path::Path;

use super::*;

fn env_of(command: &tokio::process::Command, name: &str) -> Option<Option<String>> {
    command
        .as_std()
        .get_envs()
        .find(|(key, _)| *key == OsStr::new(name))
        .map(|(_, value)| value.map(|v| v.to_string_lossy().into_owned()))
}

#[test]
fn the_create_command_never_lets_git_prompt_or_run_the_projects_helpers() {
    let command = create_command(
        Path::new("gh"),
        &["issue".to_string(), "create".to_string()],
        Path::new("."),
    );

    assert_eq!(env_of(&command, "GIT_ASKPASS"), Some(Some(String::new())));
    assert!(env_of(&command, "GIT_CONFIG_COUNT").is_some());
}
