use super::*;
use std::path::PathBuf;

const TWO_HOURS: Duration = Duration::from_secs(2 * 60 * 60);
const UUID: &str = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";

fn temp() -> PathBuf {
    let temp = crate::test_scratch::path("t");
    fs::create_dir_all(&temp).unwrap();
    temp
}

fn plant(temp: &Path, folder: &str) -> PathBuf {
    let path = temp.join(folder);
    fs::create_dir_all(path.join("inner")).unwrap();
    fs::write(path.join("inner").join("f.txt"), b"x").unwrap();
    path
}

#[test]
fn only_the_four_exact_legacy_shapes_match() {
    let cases = [
        (format!("refract-omp-config-{UUID}"), true),
        (format!("refract-dep-{UUID}"), true),
        (
            "refract-readiness-probe-4242-1700000000000000000".to_string(),
            true,
        ),
        (
            "refract-omp-login-providers-4242-1700000000000000000".to_string(),
            true,
        ),
        ("refract-scratch".to_string(), false),
        ("refract-dep-".to_string(), false),
        ("refract-dep-1234".to_string(), false),
        (format!("refract-dep-{UUID}-x"), false),
        (format!("refract-dep-{}", UUID.replace('-', "")), false),
        (format!("refract-readiness-probe-{UUID}"), false),
        ("refract-readiness-probe-4242".to_string(), false),
        ("refract-readiness-probe-4242-".to_string(), false),
        ("refract-readiness-probe-x-1".to_string(), false),
        ("refract-omp-login-providers-4242-1-2".to_string(), false),
        (format!("my-refract-dep-{UUID}"), false),
        (format!("Refract-Dep-{UUID}"), false),
        (String::new(), false),
    ];
    for (name, expected) in cases {
        assert_eq!(is_legacy_name(&name), expected, "{name}");
    }
}

#[test]
fn an_old_legacy_folder_goes_and_every_other_name_stays() {
    let temp = temp();
    let old = [
        plant(&temp, &format!("refract-omp-config-{UUID}")),
        plant(&temp, &format!("refract-dep-{UUID}")),
        plant(&temp, "refract-readiness-probe-1-2"),
        plant(&temp, "refract-omp-login-providers-3-4"),
    ];
    let other = [
        plant(&temp, "refract-scratch"),
        plant(&temp, "refract-dep-leftover"),
        plant(&temp, "unrelated"),
    ];
    let file = temp.join(format!("refract-dep-{}", uuid::Uuid::new_v4()));
    fs::write(&file, b"x").unwrap();

    let report = sweep_in(&temp, SystemTime::now() + TWO_HOURS);

    assert_eq!(
        report,
        SweepReport {
            removed: 4,
            kept: 1,
            failed: 0
        }
    );
    assert!(old.iter().all(|p| !p.exists()));
    assert!(other.iter().all(|p| p.join("inner").join("f.txt").exists()));
    assert!(file.exists());
    assert!(temp.exists());
}

#[test]
fn a_legacy_folder_up_to_an_hour_old_stays() {
    let temp = temp();
    let young = plant(&temp, &format!("refract-dep-{UUID}"));

    for age in [
        Duration::ZERO,
        Duration::from_secs(5 * 60),
        STALE_AFTER - Duration::from_secs(60),
    ] {
        let report = sweep_in(&temp, SystemTime::now() + age);
        assert_eq!(report.removed, 0, "{age:?}");
    }
    assert!(young.exists());
}

#[test]
fn a_relative_or_bare_temp_folder_is_refused() {
    for temp in [Path::new(""), Path::new("refract-dep"), Path::new("/")] {
        assert_eq!(
            sweep_in(temp, SystemTime::now() + TWO_HOURS),
            SweepReport::default(),
            "{temp:?}"
        );
    }
    #[cfg(windows)]
    assert_eq!(
        sweep_in(Path::new("C:\\"), SystemTime::now() + TWO_HOURS),
        SweepReport::default()
    );
}

#[test]
fn a_missing_temp_folder_removes_nothing() {
    let temp = crate::test_scratch::path("absent");
    assert_eq!(
        sweep_in(&temp, SystemTime::now() + TWO_HOURS),
        SweepReport::default()
    );
}

#[cfg(windows)]
#[test]
fn a_junction_named_like_a_legacy_folder_is_skipped_and_its_target_left_whole() {
    let temp = temp();
    let outside = temp.join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("keep.txt"), b"x").unwrap();
    crate::test_scratch::make_junction(&temp.join(format!("refract-dep-{UUID}")), &outside);

    let report = sweep_in(&temp, SystemTime::now() + TWO_HOURS);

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
fn a_junction_inside_a_legacy_folder_is_removed_without_touching_its_target() {
    let temp = temp();
    let outside = temp.join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("keep.txt"), b"x").unwrap();
    let legacy = plant(&temp, &format!("refract-dep-{UUID}"));
    crate::test_scratch::make_junction(&legacy.join("link"), &outside);

    let report = sweep_in(&temp, SystemTime::now() + TWO_HOURS);

    assert_eq!(report.removed, 1);
    assert!(!legacy.exists());
    assert!(outside.join("keep.txt").exists());
}

#[test]
fn an_old_folder_with_a_fresh_child_stays() {
    let temp = temp();
    let legacy = plant(&temp, &format!("refract-dep-{UUID}"));
    let folder_modified = fs::symlink_metadata(&legacy).unwrap().modified().unwrap();
    // The child is written two hours after the folder's own mtime, as a live older instance would.
    let fresh = legacy.join("fresh");
    fs::write(&fresh, b"x").unwrap();
    fs::File::options()
        .write(true)
        .open(&fresh)
        .unwrap()
        .set_modified(folder_modified + TWO_HOURS)
        .unwrap();

    let report = sweep_in(&temp, folder_modified + TWO_HOURS + Duration::from_secs(60));

    assert_eq!(report.removed, 0);
    assert!(fresh.exists());
}

#[test]
fn the_age_gate_is_exclusive_at_the_boundary() {
    let temp = temp();
    let legacy = plant(&temp, &format!("refract-dep-{UUID}"));
    let newest = [&legacy, &legacy.join("inner")]
        .iter()
        .map(|p| fs::symlink_metadata(p).unwrap().modified().unwrap())
        .max()
        .unwrap();

    assert_eq!(sweep_in(&temp, newest + STALE_AFTER).removed, 0);
    assert!(legacy.exists());
    assert_eq!(
        sweep_in(&temp, newest + STALE_AFTER + Duration::from_secs(1)).removed,
        1
    );
    assert!(!legacy.exists());
}

#[cfg(unix)]
#[test]
fn a_file_symlink_named_like_a_legacy_folder_is_skipped_and_its_target_left_whole() {
    let temp = temp();
    let outside = temp.join("outside.txt");
    fs::write(&outside, b"x").unwrap();
    std::os::unix::fs::symlink(&outside, temp.join(format!("refract-dep-{UUID}"))).unwrap();

    let report = sweep_in(&temp, SystemTime::now() + TWO_HOURS);

    assert_eq!(report.removed, 0);
    assert!(outside.exists());
}
