use super::*;
use crate::scratch::format_name;
use std::path::PathBuf;
use uuid::Uuid;

const OLD: Duration = Duration::from_secs(25 * 60 * 60);
const YOUNG: Duration = Duration::from_secs(60 * 60);
const DEAD_PID: u32 = 1111;
const LIVE_PID: u32 = 2222;

fn alive(pid: u32) -> bool {
    pid == LIVE_PID
}

fn name(pid: u32) -> String {
    format_name(pid, "dep", &Uuid::new_v4())
}

#[test]
fn only_an_old_folder_with_a_dead_owner_is_removed() {
    let cases = [
        (name(DEAD_PID), OLD, Decision::Remove),
        (name(DEAD_PID), YOUNG, Decision::Keep),
        (name(DEAD_PID), STALE_AFTER, Decision::Keep),
        (name(LIVE_PID), OLD, Decision::Keep),
        ("refract-dep-1234".to_string(), OLD, Decision::Keep),
        (String::new(), OLD, Decision::Keep),
    ];
    for (folder, age, expected) in cases {
        assert_eq!(
            decide(&folder, age, &alive),
            expected,
            "{folder} at {age:?}"
        );
    }
}

/// A scratch root and an outside folder, both inside one `test_scratch` folder.
fn planted() -> (PathBuf, PathBuf) {
    let base = crate::test_scratch::path("t");
    let root = base.join(ROOT_NAME);
    std::fs::create_dir_all(&root).unwrap();
    let outside = base.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("keep.txt"), b"keep").unwrap();
    (root, outside)
}

fn plant(root: &Path, folder: &str) -> PathBuf {
    let path = root.join(folder);
    std::fs::create_dir_all(path.join("inner")).unwrap();
    std::fs::write(path.join("inner").join("f.txt"), b"x").unwrap();
    path
}

#[test]
fn an_old_sweep_removes_only_the_dead_owner_folder() {
    let (root, outside) = planted();
    let dead = plant(&root, &name(DEAD_PID));
    let live = plant(&root, &name(LIVE_PID));
    let unparseable = plant(&root, "refract-dep-leftover");
    let file = root.join(name(DEAD_PID));
    std::fs::write(&file, b"x").unwrap();

    let report = sweep_in(&root, SystemTime::now() + OLD, &alive);

    assert_eq!(
        report,
        SweepReport {
            removed: 1,
            kept: 3,
            failed: 0
        }
    );
    assert!(!dead.exists());
    assert!(live.exists() && unparseable.exists() && file.exists());
    assert!(root.exists());
    assert!(outside.join("keep.txt").exists());
}

#[test]
fn a_young_dead_owner_folder_survives_the_sweep() {
    let (root, _outside) = planted();
    let young = plant(&root, &name(DEAD_PID));

    let report = sweep_in(&root, SystemTime::now(), &alive);

    assert_eq!(
        report,
        SweepReport {
            removed: 0,
            kept: 1,
            failed: 0
        }
    );
    assert!(young.exists());
}

#[test]
fn a_folder_named_like_ours_outside_the_literal_root_is_never_swept() {
    let base = crate::test_scratch::path("t");
    for root in [base.join("scratch"), base.clone()] {
        std::fs::create_dir_all(&root).unwrap();
        let victim = plant(&root, &name(DEAD_PID));
        let report = sweep_in(&root, SystemTime::now() + OLD, &alive);
        assert_eq!(report, SweepReport::default(), "{root:?}");
        assert!(victim.exists(), "{root:?}");
    }
}

#[test]
fn a_relative_or_bare_root_is_not_the_literal_root() {
    let base = crate::test_scratch::path("t");
    assert!(is_literal_root(&base.join(ROOT_NAME)));
    assert!(!is_literal_root(Path::new(ROOT_NAME)));
    assert!(!is_literal_root(Path::new("")));
    assert!(!is_literal_root(&base));
    #[cfg(windows)]
    assert!(!is_literal_root(Path::new("C:\\refract-scratch")));
}

#[cfg(windows)]
#[test]
fn a_junction_out_of_the_root_is_skipped_and_its_target_left_whole() {
    let (root, outside) = planted();
    crate::test_scratch::make_junction(&root.join(name(DEAD_PID)), &outside);

    let report = sweep_in(&root, SystemTime::now() + OLD, &alive);

    assert_eq!(
        report,
        SweepReport {
            removed: 0,
            kept: 1,
            failed: 0
        }
    );
    assert!(outside.join("keep.txt").exists());
}

#[cfg(windows)]
#[test]
fn a_junction_root_is_refused_and_what_it_points_at_left_whole() {
    let base = crate::test_scratch::path("t");
    let outside = base.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    let victim = plant(&outside, &name(DEAD_PID));
    let root = base.join(ROOT_NAME);
    crate::test_scratch::make_junction(&root, &outside);

    let report = sweep_in(&root, SystemTime::now() + OLD, &alive);

    assert_eq!(report, SweepReport::default());
    assert!(victim.exists());
}

#[test]
fn a_missing_root_reports_nothing() {
    let root = crate::test_scratch::path(ROOT_NAME);
    assert_eq!(
        sweep_in(&root, SystemTime::now() + OLD, &alive),
        SweepReport::default()
    );
}

#[cfg(windows)]
#[test]
fn an_entry_that_cannot_be_removed_counts_as_failed_and_the_sweep_goes_on() {
    use std::os::windows::fs::OpenOptionsExt;
    let (root, _outside) = planted();
    // NTFS lists by name, so the locked 1111 folder is met before the removable 1112 one.
    let locked = plant(&root, &name(DEAD_PID));
    let removable = plant(&root, &name(DEAD_PID + 1));
    let _held = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(locked.join("inner").join("f.txt"))
        .unwrap();

    let report = sweep_in(&root, SystemTime::now() + OLD, &alive);

    assert_eq!(
        report,
        SweepReport {
            removed: 1,
            kept: 0,
            failed: 1
        }
    );
    assert!(locked.exists());
    assert!(!removable.exists());
}

#[cfg(windows)]
#[test]
fn a_folder_owned_by_a_running_process_is_kept_by_the_real_liveness_check() {
    let (root, _outside) = planted();
    let mine = plant(&root, &name(std::process::id()));

    let report = sweep_in(&root, SystemTime::now() + OLD, &is_pid_alive);

    assert_eq!(
        report,
        SweepReport {
            removed: 0,
            kept: 1,
            failed: 0
        }
    );
    assert!(mine.exists());
}
