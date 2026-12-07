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

#[tokio::test]
async fn close_marks_closed_and_returns_the_paths_without_touching_disk() {
    let root = test_root();
    let mut dirs = ProcessDirs::new();
    let a = process_dir_in(&root, &mut dirs, "a").await.unwrap();
    let b = process_dir_in(&root, &mut dirs, "b").await.unwrap();

    let mut taken = dirs.close();
    taken.sort();

    assert_eq!(taken, vec![a.clone(), b.clone()]);
    assert!(dirs.closed && dirs.dirs.is_empty());
    assert!(
        a.exists() && b.exists(),
        "closing only hands the paths over"
    );
    assert!(dirs.close().is_empty(), "a second close has nothing left");
}

#[tokio::test]
async fn remove_all_deletes_every_folder_and_leaves_the_root() {
    let root = test_root();
    let mut dirs = ProcessDirs::new();
    let a = process_dir_in(&root, &mut dirs, "a").await.unwrap();
    let b = process_dir_in(&root, &mut dirs, "b").await.unwrap();
    tokio::fs::write(a.join("f.txt"), b"x").await.unwrap();

    remove_all(&dirs.close());

    assert!(!a.exists() && !b.exists());
    assert!(root.exists(), "only the handed-out folders go");
}

#[tokio::test]
async fn after_close_process_dir_fails_and_makes_no_folder() {
    let root = test_root();
    let mut dirs = ProcessDirs::new();
    process_dir_in(&root, &mut dirs, "a").await.unwrap();
    remove_all(&dirs.close());

    assert!(process_dir_in(&root, &mut dirs, "a").await.is_err());
    assert!(process_dir_in(&root, &mut dirs, "b").await.is_err());
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
}

#[tokio::test]
async fn try_close_closes_a_free_lock_and_skips_a_held_one() {
    let root = test_root();
    let lock = AsyncMutex::new(ProcessDirs::new());
    let made = process_dir_in(&root, &mut *lock.lock().await, "a")
        .await
        .unwrap();

    let held = lock.lock().await;
    assert_eq!(try_close(&lock), None, "a held lock is not waited for");
    assert!(!held.closed);
    drop(held);

    assert_eq!(try_close(&lock), Some(vec![made]));
    assert!(lock.lock().await.closed);
}

#[tokio::test]
async fn two_handles_with_one_label_are_distinct_and_dropping_one_keeps_the_other() {
    let root = test_root();
    let first = ScratchDir::create_in(&root, "dep").await.unwrap();
    let second = ScratchDir::create_in(&root, "dep").await.unwrap();
    let (first_path, second_path) = (first.to_path_buf(), second.to_path_buf());
    assert_ne!(first_path, second_path);

    drop(first);

    assert!(!first_path.exists());
    assert!(second_path.exists());
}

#[tokio::test]
async fn dropping_a_handle_whose_folder_is_already_gone_does_not_panic() {
    let root = test_root();
    let dir = ScratchDir::create_in(&root, "dep").await.unwrap();
    tokio::fs::remove_dir(&*dir).await.unwrap();
    drop(dir);
}

#[test]
fn a_non_ascii_name_does_not_parse() {
    let id = Uuid::new_v4();
    for name in [
        format!("12-caf\u{e9}-{id}"),
        format!("\u{661}\u{662}-dep-{id}"),
        format!("12-dep-{id}\u{e9}"),
        format!("12-\u{e9}-{}", &id.to_string()[1..]),
    ] {
        assert_eq!(parse_name(&name), None, "{name}");
    }
}

#[cfg(windows)]
#[tokio::test]
async fn a_root_that_is_a_junction_is_refused_and_nothing_is_made_through_it() {
    let base = crate::test_scratch::path("t");
    let outside = base.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    let root = base.join(ROOT_NAME);
    crate::test_scratch::make_junction(&root, &outside);

    let err = ScratchDir::create_in(&root, "dep").await.unwrap_err();

    assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
    assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0);
}
