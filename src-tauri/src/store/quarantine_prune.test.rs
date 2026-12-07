use super::*;

fn plant(dir: &Path, names: &[&str]) {
    for name in names {
        fs::write(dir.join(name), b"x").unwrap();
    }
}

fn left(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn parse_accepts_only_the_quarantine_shape() {
    let cases = [
        (
            "registry.json.corrupt-1700000000000",
            Some(("registry.json", 1_700_000_000_000)),
        ),
        ("a.b.json.corrupt-5", Some(("a.b.json", 5))),
        ("registry.json.corrupt-", None),
        ("registry.json.corrupt-12x", None),
        ("registry.json.corrupt--1", None),
        ("registry.corrupt-5", None),
        (".json.corrupt-5", None),
        ("registry.json", None),
        ("registry.json.1.2.tmp", None),
    ];
    for (name, expected) in cases {
        assert_eq!(parse(name), expected, "{name}");
    }
}

#[test]
fn keeps_the_newest_three_per_name_and_removes_the_rest() {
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
            // Numeric, not lexical: 10 is newer than 9.
            "registry.json.corrupt-9",
            "registry.json.corrupt-10",
            "settings.json.corrupt-1",
            "settings.json.corrupt-2",
            "registry.json",
            "registry.json.7.1.tmp",
            "notes.txt.corrupt-1",
        ],
    );

    assert_eq!(prune_in(&dir, None), 4);

    assert_eq!(
        left(&dir),
        [
            "notes.txt.corrupt-1",
            "registry.json",
            "registry.json.7.1.tmp",
            "registry.json.corrupt-10",
            "registry.json.corrupt-5",
            "registry.json.corrupt-9",
            "settings.json.corrupt-1",
            "settings.json.corrupt-2",
        ]
    );
}

#[test]
fn a_named_prune_leaves_other_names_alone() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(
        &dir,
        &[
            "registry.json.corrupt-1",
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4",
            "settings.json.corrupt-1",
            "settings.json.corrupt-2",
            "settings.json.corrupt-3",
            "settings.json.corrupt-4",
        ],
    );

    assert_eq!(prune_in(&dir, Some("registry.json")), 1);

    assert!(!dir.join("registry.json.corrupt-1").exists());
    assert!(dir.join("settings.json.corrupt-1").exists());
}

#[test]
fn a_folder_with_a_quarantine_name_is_never_deleted() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(
        &dir,
        &[
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4",
        ],
    );
    let folder = dir.join("registry.json.corrupt-1");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("keep.txt"), b"x").unwrap();

    assert_eq!(prune_in(&dir, None), 0);

    assert!(folder.join("keep.txt").exists());
}

#[cfg(windows)]
#[test]
fn a_junction_with_a_quarantine_name_is_skipped_and_its_target_left_whole() {
    let base = crate::test_scratch::path("d");
    let dir = base.join("data");
    let outside = base.join("outside");
    fs::create_dir_all(&dir).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("keep.txt"), b"x").unwrap();
    plant(
        &dir,
        &[
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4",
        ],
    );
    crate::test_scratch::make_junction(&dir.join("registry.json.corrupt-1"), &outside);

    assert_eq!(prune_in(&dir, None), 0);

    assert!(outside.join("keep.txt").exists());
    assert!(dir.join("registry.json.corrupt-1").exists());
}

#[cfg(unix)]
#[test]
fn a_file_symlink_with_a_quarantine_name_is_skipped_and_its_target_left_whole() {
    let base = crate::test_scratch::path("d");
    let dir = base.join("data");
    fs::create_dir_all(&dir).unwrap();
    let outside = base.join("outside.txt");
    fs::write(&outside, b"x").unwrap();
    plant(
        &dir,
        &[
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4",
        ],
    );
    std::os::unix::fs::symlink(&outside, dir.join("registry.json.corrupt-1")).unwrap();

    assert_eq!(prune_in(&dir, None), 0);

    assert!(outside.exists());
    assert!(dir.join("registry.json.corrupt-1").exists());
}

#[test]
fn a_missing_folder_removes_nothing() {
    assert_eq!(prune_in(&crate::test_scratch::path("absent"), None), 0);
}

#[tokio::test]
async fn pruning_after_a_quarantine_trims_that_name() {
    let dir = crate::test_scratch::path("d");
    fs::create_dir_all(&dir).unwrap();
    plant(
        &dir,
        &[
            "registry.json.corrupt-1",
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4",
        ],
    );

    prune_after_quarantine(&dir.join("registry.json")).await;

    assert_eq!(
        left(&dir),
        [
            "registry.json.corrupt-2",
            "registry.json.corrupt-3",
            "registry.json.corrupt-4"
        ]
    );
}
