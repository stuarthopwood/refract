// A launch in a Project the developer has not trusted (FR-609); a child of the launch tests so it
// shares their fixtures. The trusted launch's arguments are pinned by the plain-launch test above.

use super::*;
use crate::omp::untrusted_overlay;

fn untrusted_options() -> OmpProcessOptions {
    let mut opts = launch_options(false, None);
    opts.project_untrusted = true;
    opts
}

fn position_of(args: &[String], wanted: &str) -> usize {
    args.iter()
        .position(|arg| arg == wanted)
        .unwrap_or_else(|| panic!("{wanted} missing from the launch arguments"))
}

#[tokio::test]
async fn an_untrusted_launch_adds_only_the_overlay_and_the_flags_before_the_goal_overlay() {
    let dir = data_dir_with("build-untrusted", Vec::new()).await;
    let agent_config = scratch_dir("build-untrusted-agent").join("config.yml");

    let (plain_args, _) = build_args_in(
        &launch_options(false, None),
        &dir,
        Some(&agent_config),
        Ok(()),
        guard_result(),
    )
    .await
    .unwrap();
    let (untrusted, warnings) = build_args_in(
        &untrusted_options(),
        &dir,
        Some(&agent_config),
        Ok(()),
        guard_result(),
    )
    .await
    .unwrap();

    let overlay = untrusted_overlay::path(&dir, &untrusted_options().cwd)
        .to_string_lossy()
        .into_owned();
    let goal = crate::omp::goal_overlay::path(&dir)
        .to_string_lossy()
        .into_owned();
    let mut expected = plain_args.clone();
    let before_goal = position_of(&plain_args, &goal) - 1;
    expected.splice(
        before_goal..before_goal,
        strings(&["--config", &overlay, "--no-extensions", "--no-lsp"]),
    );
    assert_eq!(untrusted, expected);
    assert!(
        !plain_args.contains(&"--no-extensions".to_string()),
        "{plain_args:?}"
    );
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[tokio::test]
async fn the_untrusted_overlay_comes_before_the_plan_extra_and_restricted_configs_so_their_policies_win(
) {
    let dir = data_dir_with("build-untrusted-order", Vec::new()).await;
    let agent_config = scratch_dir("build-untrusted-order-agent").join("config.yml");
    let extra = dir.join("extra.yml");
    let restricted = dir.join("restricted.yml");
    let mut opts = launch_options(true, Some(&extra));
    opts.restricted_config = Some(restricted.clone());
    opts.project_untrusted = true;

    let (args, _) = build_args_in(&opts, &dir, Some(&agent_config), Ok(()), guard_result())
        .await
        .unwrap();

    let at = |path: &std::path::Path| position_of(&args, &path.to_string_lossy());
    let plan = at(&crate::omp::plan_overlay::path(&dir));
    let extra_at = at(&extra);
    let restricted_at = at(&restricted);
    let overlay = at(&untrusted_overlay::path(&dir, &opts.cwd));
    let skills = at(&preinstalled_overlay::path(&dir));
    assert!(overlay < plan && plan < extra_at && extra_at < restricted_at);
    assert_eq!(
        args[overlay + 1..overlay + 3],
        strings(&["--no-extensions", "--no-lsp"])
    );
    assert!(overlay + 3 < skills);
}

#[tokio::test]
async fn an_untrusted_launch_with_an_unknown_omp_config_location_warns_and_still_starts_safely() {
    let dir = data_dir_with("build-untrusted-unknown", Vec::new()).await;

    let (args, warnings) = build_args_in(&untrusted_options(), &dir, None, Ok(()), guard_result())
        .await
        .unwrap();

    assert!(args.contains(&"--no-lsp".to_string()), "{args:?}");
    assert!(
        warnings
            .iter()
            .any(|w| w == untrusted_overlay::CONFIG_UNREADABLE),
        "{warnings:?}"
    );
}

#[tokio::test]
async fn an_untrusted_launch_fails_when_its_overlay_cannot_be_written() {
    let blocker = scratch_dir("build-untrusted-blocked");
    std::fs::create_dir_all(blocker.parent().unwrap()).unwrap();
    std::fs::write(&blocker, b"not a directory").unwrap();

    let err = build_args_in(
        &untrusted_options(),
        &blocker.join("data"),
        None,
        Ok(()),
        guard_result(),
    )
    .await
    .expect_err("an untrusted Project must not start without its safe-start file");

    assert!(
        err.message.contains("not launching without it"),
        "{}",
        err.message
    );
}

fn tool_names(names: &[&str]) -> std::collections::BTreeSet<String> {
    names.iter().map(ToString::to_string).collect()
}

#[tokio::test]
async fn an_untrusted_launch_neutralises_the_tool_approvals_its_project_names() {
    let dir = data_dir_with("build-untrusted-approvals", Vec::new()).await;
    let mut opts = untrusted_options();
    opts.project_tools = tool_names(&["gitlab", "mcp__x_y", "tool_from_a_later_omp"]);

    let (args, _) = build_args_in(&opts, &dir, None, Ok(()), guard_result())
        .await
        .unwrap();

    let overlay = &args[position_of(&args, "--no-extensions") - 1];
    let parsed: serde_norway::Value =
        serde_norway::from_str(&tokio::fs::read_to_string(overlay).await.unwrap()).unwrap();
    let approval = parsed["tools"]["approval"].as_mapping().unwrap();
    for tool in ["gitlab", "mcp__x_y", "tool_from_a_later_omp"] {
        assert!(approval[tool].is_null(), "{tool} is not neutralised");
    }
}

#[tokio::test]
async fn a_projects_approvals_do_not_change_the_plan_mode_policy() {
    let dir = data_dir_with("build-untrusted-plan", Vec::new()).await;
    let mut opts = launch_options(true, None);
    opts.project_untrusted = true;
    opts.project_tools = tool_names(&["write", "edit"]);

    let (args, _) = build_args_in(&opts, &dir, None, Ok(()), guard_result())
        .await
        .unwrap();

    let plan = crate::omp::plan_overlay::path(&dir);
    assert_eq!(
        tokio::fs::read_to_string(&plan).await.unwrap(),
        crate::omp::plan_overlay::render()
    );
    let overlay = untrusted_overlay::path(&dir, &opts.cwd);
    assert!(
        position_of(&args, &overlay.to_string_lossy())
            < position_of(&args, &plan.to_string_lossy())
    );
}
