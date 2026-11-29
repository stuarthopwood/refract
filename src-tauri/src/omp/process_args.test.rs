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

#[tokio::test]
async fn a_ready_launch_passes_the_skills_overlay_and_no_hook_without_a_bundled_hook() {
    let dir = data_dir_with("items-ready", Vec::new()).await;
    let agent_config = scratch_dir("items-ready-agent").join("config.yml");

    let (args, warnings) = preinstalled_args(&dir, Some(&agent_config), Ok(())).await;

    assert_eq!(
        pairs(&args, "--config"),
        vec![preinstalled_overlay::path(&dir)
            .to_string_lossy()
            .into_owned()]
    );
    assert!(pairs(&args, "--hook").is_empty());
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

    preinstalled_args(&dir, None, Ok(())).await;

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

    let (args, warnings) = preinstalled_args(&dir, None, Ok(())).await;

    let expected = install::file_path(&dir, Kind::Hook, "on-start").unwrap();
    assert_eq!(
        pairs(&args, "--hook"),
        vec![expected.to_string_lossy().into_owned()]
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

    let (args, warnings) = preinstalled_args(&dir, None, Ok(())).await;

    assert!(pairs(&args, "--hook").is_empty());
    assert_eq!(warnings.len(), 2, "{warnings:?}");
}

#[tokio::test]
async fn items_that_are_not_ready_add_a_warning_and_no_arguments() {
    let dir = scratch_dir("items-not-ready");

    let (args, warnings) = preinstalled_args(&dir, None, Err("disk full".to_string())).await;

    assert!(args.is_empty());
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
    assert_eq!(pairs(&args, "--hook").len(), 1);
    assert_eq!(
        warnings,
        vec![preinstalled_overlay::CONFIG_UNREADABLE.to_string()]
    );
}
