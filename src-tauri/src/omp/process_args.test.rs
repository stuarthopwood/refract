use super::*;

fn scratch_dir(label: &str) -> std::path::PathBuf {
    crate::test_scratch::path(format!("{label}-{}", uuid::Uuid::new_v4()))
}

#[tokio::test]
async fn a_plan_launch_passes_the_overlay_as_a_config_file() {
    let dir = scratch_dir("plan-args-ok");
    tokio::fs::create_dir_all(&dir).await.unwrap();

    let args = plan_overlay_args(&dir).await.unwrap();

    assert_eq!(args[0], "--config");
    assert_eq!(
        args[1],
        super::super::plan_overlay::path(&dir).to_string_lossy()
    );
}

#[tokio::test]
async fn a_plan_launch_fails_when_the_overlay_cannot_be_written() {
    // A regular file where the data directory should be makes every write under it fail.
    let blocker = scratch_dir("plan-args-blocked");
    tokio::fs::create_dir_all(blocker.parent().unwrap())
        .await
        .unwrap();
    tokio::fs::write(&blocker, b"not a directory")
        .await
        .unwrap();

    let err = plan_overlay_args(&blocker.join("data"))
        .await
        .expect_err("a plan launch without its deny policy must not start");

    assert!(
        err.message.contains("not launching without it"),
        "{}",
        err.message
    );
}

fn hook_item(name: &str, enabled: bool) -> manifest::Item {
    manifest::Item {
        kind: Kind::Hook,
        name: name.to_string(),
        path: None,
        bundled_hash: String::new(),
        enabled,
        origin: manifest::Origin::Default,
        description: String::new(),
        prompt: None,
    }
}

/// A data dir whose manifest holds the bundled items plus `extra`, as a fixture for hook launches.
async fn data_dir_with(label: &str, extra: Vec<manifest::Item>) -> std::path::PathBuf {
    let dir = scratch_dir(label);
    crate::preinstalled::prepare(&dir).await.unwrap();
    let mut saved = manifest::load(&dir).await.unwrap();
    saved.items.extend(extra);
    manifest::save(&dir, &saved).await.unwrap();
    dir
}

fn pairs(args: &[String], flag: &str) -> Vec<String> {
    args.windows(2)
        .filter(|w| w[0] == flag)
        .map(|w| w[1].clone())
        .collect()
}

fn safe_delete(dir: &std::path::Path) -> String {
    install::file_path(dir, Kind::Hook, "refract-safe-delete")
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

#[tokio::test]
async fn a_ready_launch_passes_the_skills_overlay_and_the_safe_delete_hook() {
    let dir = data_dir_with("items-ready", Vec::new()).await;
    let agent_config = scratch_dir("items-ready-agent").join("config.yml");

    let (args, warnings) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    assert_eq!(
        pairs(&args, "--config"),
        vec![preinstalled_overlay::path(&dir)
            .to_string_lossy()
            .into_owned()]
    );
    assert_eq!(pairs(&args, "--hook"), vec![safe_delete(&dir)]);
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[tokio::test]
async fn a_disabled_skill_is_listed_as_ignored_in_the_overlay() {
    let dir = data_dir_with("items-disabled", Vec::new()).await;
    manifest::update(&dir, |m| {
        m.items
            .iter_mut()
            .filter(|i| i.kind == Kind::Skill)
            .for_each(|i| i.enabled = false);
        Ok::<_, manifest::ManifestError>(())
    })
    .await
    .unwrap();

    let agent_config = scratch_dir("items-disabled-agent").join("config.yml");
    preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    let text = std::fs::read_to_string(preinstalled_overlay::path(&dir)).unwrap();
    assert!(
        text.contains("ignoredSkills:\n    - \"refract-handoff\""),
        "{text}"
    );
}

#[tokio::test]
async fn an_enabled_hook_file_becomes_a_hook_pair_and_a_disabled_one_does_not() {
    let dir = data_dir_with(
        "items-hooks",
        vec![hook_item("on-start", true), hook_item("off", false)],
    )
    .await;
    for name in ["on-start", "off"] {
        let file = install::file_path(&dir, Kind::Hook, name).unwrap();
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "export default () => {};").unwrap();
    }

    let agent_config = scratch_dir("items-hooks-agent").join("config.yml");
    let (args, warnings) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    assert_eq!(
        pairs(&args, "--hook"),
        vec![
            install::file_path(&dir, Kind::Hook, "on-start")
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            safe_delete(&dir)
        ]
    );
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[tokio::test]
async fn a_hook_whose_file_is_missing_or_name_is_unsafe_is_skipped_with_a_warning() {
    let dir = data_dir_with(
        "items-hook-bad",
        vec![hook_item("gone", true), hook_item("../escape", true)],
    )
    .await;

    let agent_config = scratch_dir("items-hook-bad-agent").join("config.yml");
    let (args, warnings) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    assert_eq!(pairs(&args, "--hook"), vec![safe_delete(&dir)]);
    assert_eq!(warnings.len(), 2, "{warnings:?}");
}

#[tokio::test]
async fn a_launch_without_an_omp_folder_skips_the_overlay_and_keeps_the_hooks() {
    let dir = data_dir_with("items-no-agent", vec![hook_item("on-start", true)]).await;
    write_hooks(&dir, &["on-start"]).await;

    let (args, warnings) = preinstalled_args(&dir, None, Ok(())).await;

    assert!(pairs(&args, "--config").is_empty());
    assert!(!preinstalled_overlay::path(&dir).exists());
    assert_eq!(pairs(&args, "--hook").len(), 2);
    assert_eq!(
        warnings,
        vec![preinstalled_overlay::AGENT_DIR_UNKNOWN.to_string()]
    );
}

#[tokio::test]
async fn items_that_are_not_ready_add_a_warning_and_load_no_hook() {
    let dir = scratch_dir("items-not-ready");
    let agent_config = scratch_dir("items-not-ready-agent").join("config.yml");

    let (args, warnings) =
        preinstalled_args(&dir, Some(&agent_config), Err("disk full".to_string())).await;

    assert!(pairs(&args, "--hook").is_empty());
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("disk full"), "{warnings:?}");
}

#[tokio::test]
async fn an_unreadable_omp_config_skips_the_overlay_but_keeps_the_hooks() {
    let dir = data_dir_with("items-bad-config", vec![hook_item("on-start", true)]).await;
    let hook = install::file_path(&dir, Kind::Hook, "on-start").unwrap();
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "x").unwrap();
    // A folder where config.yml should be makes the read fail without being "not found".
    let config = scratch_dir("items-bad-config-agent").join("config.yml");
    std::fs::create_dir_all(&config).unwrap();

    let (args, warnings) = preinstalled_args(&dir, Some(&config), Ok(())).await;

    assert!(pairs(&args, "--config").is_empty());
    assert_eq!(pairs(&args, "--hook").len(), 2);
    assert_eq!(
        warnings,
        vec![preinstalled_overlay::CONFIG_UNREADABLE.to_string()]
    );
}

async fn write_hooks(dir: &std::path::Path, names: &[&str]) {
    for name in names {
        let file = install::file_path(dir, Kind::Hook, name).unwrap();
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "export default () => {};").unwrap();
    }
}

#[tokio::test]
async fn two_enabled_hooks_load_in_name_order_after_the_skills_overlay() {
    let dir = data_dir_with(
        "items-two-hooks",
        vec![hook_item("zeta", true), hook_item("alpha", true)],
    )
    .await;
    write_hooks(&dir, &["zeta", "alpha"]).await;
    let agent_config = scratch_dir("items-two-hooks-agent").join("config.yml");

    let (args, warnings) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    let hook = |name: &str| {
        install::file_path(&dir, Kind::Hook, name)
            .unwrap()
            .to_string_lossy()
            .into_owned()
    };
    assert_eq!(
        args,
        vec![
            "--config".to_string(),
            preinstalled_overlay::path(&dir)
                .to_string_lossy()
                .into_owned(),
            "--hook".to_string(),
            hook("alpha"),
            "--hook".to_string(),
            hook("refract-safe-delete"),
            "--hook".to_string(),
            hook("zeta"),
        ]
    );
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[tokio::test]
async fn a_failed_install_still_loads_the_items_whose_file_exists() {
    let dir = data_dir_with("items-partial", vec![hook_item("on-start", true)]).await;
    write_hooks(&dir, &["on-start"]).await;

    let (args, warnings) = preinstalled_args(&dir, None, Err("probe.js: denied".to_string())).await;

    assert_eq!(pairs(&args, "--hook").len(), 2);
    assert!(warnings[0].contains("probe.js: denied"), "{warnings:?}");
}

fn skills_overlay_text(dir: &std::path::Path) -> String {
    std::fs::read_to_string(preinstalled_overlay::path(dir)).unwrap()
}

#[tokio::test]
async fn a_toggle_in_the_manifest_changes_the_overlay_and_the_hook_pair() {
    let dir = data_dir_with("items-toggle", vec![hook_item("on-start", true)]).await;
    write_hooks(&dir, &["on-start"]).await;
    let agent_config = scratch_dir("items-toggle-agent").join("config.yml");
    let set = |kind: Kind, name: &'static str, enabled: bool| {
        let dir = dir.clone();
        async move {
            manifest::update(&dir, |m| {
                crate::preinstalled::items::set_enabled(m, kind, name, enabled).unwrap();
                Ok::<_, manifest::ManifestError>(())
            })
            .await
            .unwrap();
        }
    };

    let (on, _) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;
    assert!(!skills_overlay_text(&dir).contains("refract-handoff"));
    assert_eq!(pairs(&on, "--hook").len(), 2);

    set(Kind::Skill, "refract-handoff", false).await;
    set(Kind::Hook, "on-start", false).await;
    let (off, _) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    assert!(skills_overlay_text(&dir).contains("\"refract-handoff\""));
    assert_eq!(pairs(&off, "--hook"), vec![safe_delete(&dir)]);
}

#[tokio::test]
async fn disabling_the_safe_delete_hook_drops_its_hook_pair_and_keeps_its_file() {
    let dir = data_dir_with("items-safe-delete-off", Vec::new()).await;
    let agent_config = scratch_dir("items-safe-delete-off-agent").join("config.yml");
    let (on, _) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;
    assert_eq!(pairs(&on, "--hook"), vec![safe_delete(&dir)]);

    manifest::update(&dir, |m| {
        crate::preinstalled::items::set_enabled(m, Kind::Hook, "refract-safe-delete", false)
            .unwrap();
        Ok::<_, manifest::ManifestError>(())
    })
    .await
    .unwrap();
    let (off, warnings) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    assert!(pairs(&off, "--hook").is_empty());
    assert!(warnings.is_empty(), "{warnings:?}");
    assert!(std::path::Path::new(&safe_delete(&dir)).is_file());
}

fn launch_options(plan_mode: bool, extra: Option<&std::path::Path>) -> OmpProcessOptions {
    let mut opts = OmpProcessOptions::new(
        std::path::PathBuf::from("work"),
        crate::omp::process::ApprovalMode::Ask,
    );
    opts.plan_mode = plan_mode;
    opts.extra_config = extra.map(std::path::Path::to_path_buf);
    opts
}

fn guard_result() -> (Vec<String>, Vec<String>) {
    let args = [
        "--config",
        "guard.yml",
        "--append-system-prompt",
        "rules.md",
    ];
    (args.iter().map(ToString::to_string).collect(), Vec::new())
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(ToString::to_string).collect()
}

#[tokio::test]
async fn a_plain_launch_is_the_base_flags_the_guard_arguments_and_the_skills_overlay() {
    let dir = data_dir_with("build-plain", Vec::new()).await;
    let agent_config = scratch_dir("build-plain-agent").join("config.yml");

    let (args, warnings) = build_args_in(
        &launch_options(false, None),
        &dir,
        Some(&agent_config),
        Ok(()),
        guard_result(),
    )
    .await
    .unwrap();

    let mut expected = strings(&[
        "--mode",
        "rpc-ui",
        "--approval-mode=always-ask",
        "--config",
        "guard.yml",
        "--append-system-prompt",
        "rules.md",
        "--config",
    ]);
    expected.push(
        super::super::goal_overlay::path(&dir)
            .to_string_lossy()
            .into_owned(),
    );
    expected.push("--config".to_string());
    expected.push(
        preinstalled_overlay::path(&dir)
            .to_string_lossy()
            .into_owned(),
    );
    expected.extend(strings(&["--hook", &safe_delete(&dir)]));
    assert_eq!(args, expected);
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[tokio::test]
async fn a_plan_launch_orders_the_configs_and_only_the_last_one_writes_the_skill_lists() {
    let dir = data_dir_with("build-plan", vec![hook_item("on-start", true)]).await;
    write_hooks(&dir, &["on-start"]).await;
    let agent_config = scratch_dir("build-plan-agent").join("config.yml");
    let extra = dir.join("extra.yml");
    std::fs::write(&extra, "other: 1\n").unwrap();

    let (args, warnings) = build_args_in(
        &launch_options(true, Some(&extra)),
        &dir,
        Some(&agent_config),
        Ok(()),
        guard_result(),
    )
    .await
    .unwrap();

    let plan = super::super::plan_overlay::path(&dir)
        .to_string_lossy()
        .into_owned();
    let goal = super::super::goal_overlay::path(&dir)
        .to_string_lossy()
        .into_owned();
    let skills = preinstalled_overlay::path(&dir)
        .to_string_lossy()
        .into_owned();
    let hook = install::file_path(&dir, Kind::Hook, "on-start")
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert_eq!(
        args[3..],
        strings(&[
            "--config",
            "guard.yml",
            "--append-system-prompt",
            "rules.md",
            "--config",
            &plan,
            "--config",
            &goal,
            "--config",
            &extra.to_string_lossy(),
            "--config",
            &skills,
            "--hook",
            &hook,
            "--hook",
            &safe_delete(&dir),
        ])
    );
    assert!(warnings.is_empty(), "{warnings:?}");
    // omp merges `--config` files in order, so a later file replaces an earlier one's `skills.` lists.
    for file in [&plan, &extra.to_string_lossy().into_owned()] {
        assert!(
            !std::fs::read_to_string(file).unwrap().contains("skills"),
            "{file}"
        );
    }
}

async fn launch_args_for(profile: ToolProfile, label: &str) -> Result<Vec<String>, ProcessError> {
    let dir = data_dir_with(label, Vec::new()).await;
    let mut opts = launch_options(false, None);
    opts.tool_profile = profile;
    build_args_in(&opts, &dir, None, Ok(()), guard_result())
        .await
        .map(|(args, _)| args)
}

#[tokio::test]
async fn a_standard_launch_passes_no_tool_list() {
    let args = launch_args_for(ToolProfile::Standard, "tools-standard")
        .await
        .unwrap();

    assert!(!args.iter().any(|a| a == "--tools"), "{args:?}");
}

#[tokio::test]
async fn a_director_launch_passes_its_tool_list_without_the_mutating_tools() {
    let args = launch_args_for(ToolProfile::Director { strict: false }, "tools-director")
        .await
        .unwrap();

    let list = pairs(&args, "--tools");
    assert_eq!(list.len(), 1, "{args:?}");
    let names: Vec<&str> = list[0].split(',').collect();
    for mutating in ["edit", "write", "ast_edit", "bash", "eval", "debug", "lsp"] {
        assert!(!names.contains(&mutating), "{mutating} in {names:?}");
    }
    assert!(names.contains(&"task"), "the Director must delegate");
    assert!(!args.iter().any(|a| a == "--no-tools"), "{args:?}");
}

#[tokio::test]
async fn a_strict_director_launch_passes_only_delegation_tools() {
    let args = launch_args_for(ToolProfile::Director { strict: true }, "tools-strict")
        .await
        .unwrap();

    assert_eq!(pairs(&args, "--tools"), vec!["task,wait".to_string()]);
}

#[tokio::test]
async fn a_manager_launch_passes_the_director_tool_list() {
    let manager = launch_args_for(ToolProfile::Manager, "tools-manager")
        .await
        .unwrap();
    let director = launch_args_for(ToolProfile::Director { strict: false }, "tools-director-2")
        .await
        .unwrap();

    assert_eq!(pairs(&manager, "--tools"), pairs(&director, "--tools"));
    assert_eq!(pairs(&manager, "--tools").len(), 1, "{manager:?}");
}

#[tokio::test]
async fn no_director_launch_passes_a_flag_that_could_hand_task_subagents_host_tools() {
    // Host tools reach a Session only through `set_host_tools` after launch, so a subagent can only
    // get one through a launch flag; every flag a Director, strict Director or Manager launch passes
    // must be one this list names, and none of them registers tools.
    const KNOWN: [&str; 7] = [
        "--mode",
        "--approval-mode",
        "--tools",
        "--config",
        "--hook",
        "--cwd",
        "--append-system-prompt",
    ];
    for (label, profile) in [
        ("staff-director", ToolProfile::Director { strict: false }),
        ("staff-strict", ToolProfile::Director { strict: true }),
        ("staff-manager", ToolProfile::Manager),
    ] {
        let args = launch_args_for(profile, label).await.unwrap();
        for arg in args.iter().filter(|a| a.starts_with("--")) {
            let flag = arg.split('=').next().unwrap();
            assert!(
                KNOWN.contains(&flag),
                "{label}: unexpected flag {arg} in {args:?}"
            );
        }
        for list in pairs(&args, "--tools") {
            assert!(!list.contains("refract_"), "{label}: {list}");
        }
    }
}

#[test]
fn a_director_profile_with_no_list_fails_the_launch() {
    let profile = ToolProfile::Director { strict: false };

    for list in [None, Some(Vec::new())] {
        let err =
            tools_args_for(profile, list).expect_err("no list must not launch with all tools");
        assert!(
            err.message.contains("not launching without it"),
            "{}",
            err.message
        );
    }
}

#[tokio::test]
async fn a_launch_whose_items_are_not_ready_warns_and_goes_ahead() {
    let dir = scratch_dir("build-not-ready");
    std::fs::create_dir_all(&dir).unwrap();

    let (args, warnings) = build_args_in(
        &launch_options(false, None),
        &dir,
        None,
        Err("disk full".to_string()),
        guard_result(),
    )
    .await
    .unwrap();

    assert_eq!(
        args[..3],
        strings(&["--mode", "rpc-ui", "--approval-mode=always-ask"])
    );
    assert_eq!(
        pairs(&args, "--config"),
        vec![
            "guard.yml".to_string(),
            super::super::goal_overlay::path(&dir)
                .to_string_lossy()
                .into_owned()
        ]
    );
    assert!(
        warnings.iter().any(|w| w.contains("disk full")),
        "{warnings:?}"
    );
}

#[tokio::test]
async fn a_goal_overlay_that_cannot_be_written_warns_and_the_launch_args_still_build() {
    let blocker = scratch_dir("build-goal-blocked");
    std::fs::create_dir_all(blocker.parent().unwrap()).unwrap();
    std::fs::write(&blocker, b"not a directory").unwrap();
    let dir = blocker.join("data");

    let (args, warnings) = build_args_in(
        &launch_options(false, None),
        &dir,
        None,
        Ok(()),
        guard_result(),
    )
    .await
    .unwrap();

    assert_eq!(
        args[..3],
        strings(&["--mode", "rpc-ui", "--approval-mode=always-ask"])
    );
    assert!(
        !args.iter().any(|a| a.ends_with("goal-mode.yml")),
        "{args:?}"
    );
    assert!(
        warnings
            .iter()
            .any(|w| w.contains("Goal mode is unavailable")),
        "{warnings:?}"
    );
}

#[path = "process_args_untrusted.test.rs"]
mod untrusted;

#[path = "process_args_pins.test.rs"]
mod pins;
