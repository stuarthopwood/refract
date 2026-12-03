use super::*;

const TWO_HOURS: Duration = Duration::from_secs(2 * 60 * 60);

fn plant(dir: &Path, names: &[&str]) {
    for name in names {
        fs::write(dir.join(name), b"x").unwrap();
    }
}

#[test]
fn only_the_atomic_write_shape_is_a_tmp_name() {
    let cases = [
        ("registry.json.1.1.tmp", true),
        ("settings.json.4242.17.tmp", true),
        ("a.b.json.9.0.tmp", true),
        ("registry.json.1.tmp", false),
        ("registry.json.x.1.tmp", false),
        ("registry.json.1.y.tmp", false),
        ("registry.json.1.1.tmp.bak", false),
        ("registry.txt.1.1.tmp", false),
        (".json.1.1.tmp", false),
        ("registry.json", false),
        ("registry.json.corrupt-1", false),
        ("registry.json.1..tmp", false),
    ];
    for (name, expected) in cases {
        assert_eq!(is_tmp_name(name), expected, "{name}");
    }
}

#[test]
fn removes_only_old_tmp_files_and_nothing_else() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(
        &dir,
        &[
            "registry.json.1.1.tmp",
            "registry.json",
            "settings.json",
            "registry.json.corrupt-1",
            "notes.tmp",
            "other.txt.1.1.tmp",
        ],
    );
    let folder = dir.join("folder.json.1.1.tmp");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("keep.txt"), b"x").unwrap();

    assert_eq!(sweep_tmp_in(&dir, SystemTime::now() + TWO_HOURS), 1);

    assert!(!dir.join("registry.json.1.1.tmp").exists());
    for kept in [
        "registry.json",
        "settings.json",
        "registry.json.corrupt-1",
        "notes.tmp",
        "other.txt.1.1.tmp",
    ] {
        assert!(dir.join(kept).exists(), "{kept}");
    }
    assert!(folder.join("keep.txt").exists());
}

#[test]
fn a_tmp_file_up_to_an_hour_old_stays() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(&dir, &["registry.json.1.1.tmp"]);

    for age in [
        Duration::ZERO,
        Duration::from_secs(5 * 60),
        STALE_AFTER - Duration::from_secs(60),
    ] {
        assert_eq!(sweep_tmp_in(&dir, SystemTime::now() + age), 0, "{age:?}");
    }
    assert!(dir.join("registry.json.1.1.tmp").exists());
}

#[test]
fn a_file_modified_in_the_future_stays() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(&dir, &["registry.json.1.1.tmp"]);

    assert_eq!(sweep_tmp_in(&dir, SystemTime::now() - TWO_HOURS), 0);
    assert!(dir.join("registry.json.1.1.tmp").exists());
}

#[cfg(windows)]
#[test]
fn a_junction_named_like_a_tmp_file_is_skipped_and_its_target_left_whole() {
    let base = crate::test_scratch::path("d");
    let dir = base.join("data");
    let outside = base.join("outside");
    fs::create_dir_all(&dir).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("keep.txt"), b"x").unwrap();
    crate::test_scratch::make_junction(&dir.join("registry.json.1.1.tmp"), &outside);

    assert_eq!(sweep_tmp_in(&dir, SystemTime::now() + TWO_HOURS), 0);

    assert!(outside.join("keep.txt").exists());
}

#[cfg(unix)]
#[test]
fn a_file_symlink_named_like_a_tmp_file_is_skipped_and_its_target_left_whole() {
    let base = crate::test_scratch::path("d");
    let dir = base.join("data");
    fs::create_dir_all(&dir).unwrap();
    let outside = base.join("outside.txt");
    fs::write(&outside, b"x").unwrap();
    std::os::unix::fs::symlink(&outside, dir.join("registry.json.1.1.tmp")).unwrap();

    assert_eq!(sweep_tmp_in(&dir, SystemTime::now() + TWO_HOURS), 0);

    assert!(outside.exists());
    assert!(dir.join("registry.json.1.1.tmp").exists());
}

#[test]
fn the_age_gate_is_exclusive_at_the_boundary() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(&dir, &["registry.json.1.1.tmp"]);
    let modified = fs::symlink_metadata(dir.join("registry.json.1.1.tmp"))
        .unwrap()
        .modified()
        .unwrap();

    assert_eq!(sweep_tmp_in(&dir, modified + STALE_AFTER), 0);
    assert!(dir.join("registry.json.1.1.tmp").exists());
    assert_eq!(
        sweep_tmp_in(&dir, modified + STALE_AFTER + Duration::from_secs(1)),
        1
    );
}

#[test]
fn a_missing_data_dir_removes_nothing() {
    let dir = crate::test_scratch::path("absent");
    assert_eq!(sweep_tmp_in(&dir, SystemTime::now() + TWO_HOURS), 0);
}

#[tokio::test]
async fn the_startup_sweep_trims_quarantine_files_and_keeps_a_fresh_tmp_file() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(
        &dir,
        &[
            "registry.json.corrupt-1",
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4",
            "registry.json.corrupt-5",
            "registry.json.1.1.tmp",
            "registry.json",
        ],
    );

    sweep_data_dir(dir.clone()).await;

    assert!(!dir.join("registry.json.corrupt-1").exists());
    assert!(!dir.join("registry.json.corrupt-2").exists());
    assert!(dir.join("registry.json.corrupt-3").exists());
    assert!(dir.join("registry.json.1.1.tmp").exists());
    assert!(dir.join("registry.json").exists());
}
