use super::*;
use std::panic::{catch_unwind, AssertUnwindSafe};
use uuid::Uuid;

fn test_root() -> PathBuf {
    crate::test_scratch::path(ROOT_NAME)
}

#[tokio::test]
async fn create_then_drop_removes_the_folder_and_what_is_inside() {
    let root = test_root();
    let dir = ScratchDir::create_in(&root, "dep").await.unwrap();
    let path = dir.to_path_buf();
    tokio::fs::write(path.join("a.txt"), b"x").await.unwrap();
    assert!(path.starts_with(&root));
    drop(dir);
    assert!(!path.exists());
    assert!(
        root.exists(),
        "only the handle's folder goes, never the root"
    );
}

#[tokio::test]
async fn a_panic_while_a_handle_is_live_removes_the_folder() {
    let root = test_root();
    let dir = ScratchDir::create_in(&root, "dep").await.unwrap();
    let path = dir.to_path_buf();
    let outcome = catch_unwind(AssertUnwindSafe(move || {
        let _held = dir;
        panic!("owner failed");
    }));
    assert!(outcome.is_err());
    assert!(!path.exists());
}

#[test]
fn a_folder_name_round_trips_through_the_parser() {
    let name = format_name(4242, "readiness-probe", &Uuid::new_v4());
    let parsed = parse_name(&name).unwrap();
    assert_eq!(parsed.pid, 4242);
    assert_eq!(parsed.label, "readiness-probe");
}

#[test]
fn names_that_are_not_ours_do_not_parse() {
    let id = Uuid::new_v4();
    for name in [
        "".to_string(),
        "refract-dep-abc".to_string(),
        format!("x-dep-{id}"),
        format!("12-{id}"),
        format!("12--{id}"),
        format!("12-Dep-{id}"),
        format!("12-dep-{}", &id.to_string()[1..]),
        format!("99999999999-dep-{id}"),
    ] {
        assert_eq!(parse_name(&name), None, "{name}");
    }
}

#[tokio::test]
async fn a_bad_label_is_refused_and_makes_nothing() {
    let root = test_root();
    for label in ["", "Dep", "..", "a/b", "a\\b", "a.b", "a b"] {
        let err = ScratchDir::create_in(&root, label).await.unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput, "{label:?}");
    }
    assert!(!root.exists());
}

#[tokio::test]
async fn process_dir_returns_the_same_path_twice_and_recreates_it_after_removal() {
    let root = test_root();
    let mut dirs = ProcessDirs::new();
    let first = process_dir_in(&root, &mut dirs, "omp-config")
        .await
        .unwrap();
    let again = process_dir_in(&root, &mut dirs, "omp-config")
        .await
        .unwrap();
    assert_eq!(first, again);

    tokio::fs::remove_dir(&first).await.unwrap();
    let third = process_dir_in(&root, &mut dirs, "omp-config")
        .await
        .unwrap();
    assert!(third.exists());
    assert_eq!(
        parse_name(third.file_name().unwrap().to_str().unwrap())
            .unwrap()
            .label,
        "omp-config"
    );
}

#[tokio::test]
async fn process_dirs_for_two_labels_are_separate_folders() {
    let root = test_root();
    let mut dirs = ProcessDirs::new();
    let a = process_dir_in(&root, &mut dirs, "a").await.unwrap();
    let b = process_dir_in(&root, &mut dirs, "b").await.unwrap();
    assert_ne!(a, b);
}
