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
async fn build_args(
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

    #[tokio::test]
    async fn stacked_adds_the_block_without_a_second_append_flag() {
        let dir = std::env::temp_dir().join(format!("refract-args-stacked-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for stacked in [false, true] {
            let (args, _) = build_args(&dir, true, stacked, false, None).await;
            assert_eq!(
                args.iter()
                    .filter(|a| *a == "--append-system-prompt")
                    .count(),
                1
            );
            let text = std::fs::read_to_string(&args[1]).unwrap();
            assert_eq!(text.contains("gh stack"), stacked);
        }
        let _ = std::fs::remove_dir_all(&dir);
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
        assert_ne!(personal_args[1], project_args[1]);
        assert_ne!(project_args[1], plain_args[1]);
        let read = |args: &[String]| std::fs::read_to_string(&args[1]).unwrap();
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
