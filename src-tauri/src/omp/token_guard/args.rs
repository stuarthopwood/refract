// Extra `omp` launch arguments. An unwritable file is left out and reported as a warning; the session still launches.

use std::path::Path;

use super::rules::PeerNotice;
use super::{legacy, migrate, overlay, rules};

fn warn(warnings: &mut Vec<String>, reason: String) {
    log::warn!("token guard: {reason}");
    warnings.push(reason);
}

/// Regenerates the rules file in `dir` and returns the arguments for the files that were written, plus a warning for each one that was not.
/// Until the migration to the global omp config has succeeded, the legacy overlay still applies.
pub async fn launch_args(
    dir: &Path,
    stacked: bool,
    staff_names: bool,
    peer: Option<&PeerNotice>,
) -> (Vec<String>, Vec<String>) {
    let migrated = migrate::ensure(dir).await;
    build_args(dir, migrated, stacked, staff_names, peer).await
}

/// Split from `launch_args` so a test can pick the migrated or legacy branch without touching the real omp config.
pub(crate) async fn build_args(
    dir: &Path,
    migrated: bool,
    stacked: bool,
    staff_names: bool,
    peer: Option<&PeerNotice>,
) -> (Vec<String>, Vec<String>) {
    let mut args = Vec::new();
    let mut warnings = Vec::new();
    if !migrated {
        overlay::note_legacy_launch();
        let legacy = legacy::effective(dir).await;
        match overlay::write_legacy(dir, &legacy).await {
            Ok(path) => {
                args.push("--config".to_string());
                args.push(path.to_string_lossy().into_owned());
            }
            Err(err) => warn(
                &mut warnings,
                format!("could not write the agent overlay ({err})"),
            ),
        }
    }
    // Later `--config` overlays win, so the pins go last to beat a stored legacy choice.
    match overlay::write_pins(dir).await {
        Ok(path) => {
            args.push("--config".to_string());
            args.push(path.to_string_lossy().into_owned());
        }
        Err(err) => warn(
            &mut warnings,
            format!("could not write the agent pins overlay ({err})"),
        ),
    }
    match rules::write(dir, stacked, staff_names, peer).await {
        Ok(path) => {
            args.push("--append-system-prompt".to_string());
            args.push(path.to_string_lossy().into_owned());
        }
        Err(err) => warn(
            &mut warnings,
            format!("could not write the rules file ({err})"),
        ),
    }
    (args, warnings)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The flag is process-global and never reset, so only the legacy-sets-it direction is order-proof.
    #[tokio::test]
    async fn the_legacy_branch_marks_a_legacy_session_launched() {
        let dir = std::env::temp_dir().join(format!("refract-args-legacy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (args, _) = build_args(&dir, false, false, false, None).await;
        assert!(overlay::legacy_session_launched());
        assert!(args.iter().any(|a| a == "--config"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn rules_path(args: &[String]) -> &str {
        let at = args
            .iter()
            .position(|a| a == "--append-system-prompt")
            .expect("rules flag");
        &args[at + 1]
    }

    fn config_paths(args: &[String]) -> Vec<&str> {
        args.windows(2)
            .filter(|pair| pair[0] == "--config")
            .map(|pair| pair[1].as_str())
            .collect()
    }

    #[tokio::test]
    async fn every_launch_pins_the_omp_todo_off_whether_migrated_or_not() {
        let dir = tempfile::tempdir().unwrap();
        for migrated in [true, false] {
            let (args, warnings) = build_args(dir.path(), migrated, false, false, None).await;
            assert!(warnings.is_empty(), "{warnings:?}");
            let pins = config_paths(&args)
                .into_iter()
                .find(|path| path.ends_with(overlay::PINS_FILE_NAME))
                .expect("pins overlay");
            let text = std::fs::read_to_string(pins).unwrap();
            assert!(text.contains("todo:\n  enabled: false\n"), "{text}");
        }
    }

    // Later overlays win (omp://config-usage.md "later files override earlier files").
    #[tokio::test]
    async fn a_stored_todo_enabled_override_cannot_beat_the_pins_overlay() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            legacy::path(dir.path()),
            r#"{"version":2,"overrides":{"todo.enabled":true}}"#,
        )
        .unwrap();
        let (args, warnings) = build_args(dir.path(), false, false, false, None).await;
        assert!(warnings.is_empty(), "{warnings:?}");
        let configs = config_paths(&args);
        assert_eq!(configs.len(), 2, "{configs:?}");
        assert!(configs[0].ends_with(overlay::FILE_NAME), "{configs:?}");
        assert!(configs[1].ends_with(overlay::PINS_FILE_NAME), "{configs:?}");
        let legacy_text = std::fs::read_to_string(configs[0]).unwrap();
        assert!(
            legacy_text.contains("todo:\n  enabled: true\n"),
            "{legacy_text}"
        );
    }

    #[tokio::test]
    async fn stacked_adds_the_block_without_a_second_append_flag() {
        let dir = tempfile::tempdir().unwrap();
        for stacked in [false, true] {
            let (args, _) = build_args(dir.path(), true, stacked, false, None).await;
            assert_eq!(
                args.iter()
                    .filter(|a| *a == "--append-system-prompt")
                    .count(),
                1
            );
            let text = std::fs::read_to_string(rules_path(&args)).unwrap();
            assert_eq!(text.contains("gh stack"), stacked);
        }
    }

    #[tokio::test]
    async fn a_personal_and_a_project_launch_get_different_rules_files_from_one_folder() {
        let dir = tempfile::tempdir().unwrap();
        let personal = PeerNotice::PersonalAgent {
            name: "Skippy".to_string(),
            messageable: true,
        };
        let project = PeerNotice::Project {
            personal_name: Some("Skippy".to_string()),
        };
        let (personal_args, _) = build_args(dir.path(), true, false, false, Some(&personal)).await;
        let (project_args, _) = build_args(dir.path(), true, false, false, Some(&project)).await;
        let (plain_args, _) = build_args(dir.path(), true, false, false, None).await;
        assert_ne!(rules_path(&personal_args), rules_path(&project_args));
        assert_ne!(rules_path(&project_args), rules_path(&plain_args));
        let read = |args: &[String]| std::fs::read_to_string(rules_path(args)).unwrap();
        assert!(read(&personal_args).contains("Your name is Skippy."));
        assert!(read(&project_args)
            .contains("personal=\"true\" comes from Skippy, the developer's Personal Agent."));
        assert!(!read(&plain_args).contains("Skippy"));
        for args in [&personal_args, &project_args, &plain_args] {
            assert_eq!(
                args.iter()
                    .filter(|a| *a == "--append-system-prompt")
                    .count(),
                1
            );
        }
    }
}
