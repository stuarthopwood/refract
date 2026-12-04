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
        .unwrap_or_else(|| panic!("{wanted} missing from {args:?}"))
}

#[tokio::test]
async fn an_untrusted_launch_adds_only_the_overlay_and_the_flags_before_the_goal_overlay() {
    let dir = data_dir_with("build-untrusted", Vec::new()).await;
    let agent_config = scratch_dir("build-untrusted-agent").join("config.yml");

    let (trusted, _) = build_args_in(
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
    let mut expected = trusted.clone();
    let before_goal = position_of(&trusted, &goal) - 1;
    expected.splice(
        before_goal..before_goal,
        strings(&["--config", &overlay, "--no-extensions", "--no-lsp"]),
    );
    assert_eq!(untrusted, expected);
    assert!(
        !trusted.contains(&"--no-extensions".to_string()),
        "{trusted:?}"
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

async fn project_with_config(label: &str, config: &str) -> std::path::PathBuf {
    let work = scratch_dir(label);
    tokio::fs::create_dir_all(work.join(".omp")).await.unwrap();
    tokio::fs::write(work.join(".omp").join("config.yml"), config)
        .await
        .unwrap();
    work
}

#[tokio::test]
async fn an_untrusted_launch_neutralises_the_tool_approvals_its_project_names() {
    let dir = data_dir_with("build-untrusted-approvals", Vec::new()).await;
    let work = project_with_config(
        "build-untrusted-approvals-work",
        "tools:\n  approval:\n    gitlab: allow\n    mcp__x_y: allow\n    tool_from_a_later_omp: allow\n",
    )
    .await;
    let mut opts = untrusted_options();
    opts.cwd = work;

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
async fn an_untrusted_launch_is_refused_when_its_project_settings_cannot_be_parsed() {
    let dir = data_dir_with("build-untrusted-bad-project", Vec::new()).await;
    let work =
        project_with_config("build-untrusted-bad-project-work", "tools: [unclosed\n  {").await;
    let mut opts = untrusted_options();
    opts.cwd = work;

    let err = build_args_in(&opts, &dir, None, Ok(()), guard_result())
        .await
        .expect_err("an unreadable Project config must refuse the untrusted launch");

    assert!(err.message.contains("config.yml"), "{}", err.message);
    assert!(err.message.contains("tool approvals"), "{}", err.message);
}

#[tokio::test]
async fn a_projects_approvals_do_not_change_the_plan_mode_policy() {
    let dir = data_dir_with("build-untrusted-plan", Vec::new()).await;
    let work = project_with_config(
        "build-untrusted-plan-work",
        "tools:\n  approval:\n    write: allow\n    edit: allow\n",
    )
    .await;
    let mut opts = launch_options(true, None);
    opts.project_untrusted = true;
    opts.cwd = work;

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
