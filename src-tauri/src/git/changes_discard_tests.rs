// Tests for `changes_discard.rs`, against real temp repos; every refusal asserts the files are intact.

use super::*;
use crate::git::test_support::{init_repo, run_git};

async fn write(repo: &Path, relative: &str, content: &str) {
    let path = repo.join(relative);
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await.unwrap();
    }
    tokio::fs::write(path, content).await.unwrap();
}

async fn read(repo: &Path, relative: &str) -> String {
    tokio::fs::read_to_string(repo.join(relative))
        .await
        .unwrap()
}

async fn status(repo: &Path) -> String {
    let result = git_raw(repo, &["status", "--porcelain"], None).await;
    assert_eq!(result.code, 0, "{}", result.stderr);
    result.stdout
}

fn paths(list: &[&str]) -> Vec<String> {
    list.iter().map(|p| p.to_string()).collect()
}

#[tokio::test]
async fn changes_group_restores_the_worktree_and_keeps_the_staged_copy() {
    let repo = init_repo().await;
    write(&repo, "README.md", "staged edit\n").await;
    run_git(&repo, &["add", "README.md"]).await;
    write(&repo, "README.md", "unstaged edit\n").await;

    discard_files(&repo, DiscardGroup::Changes, &paths(&["README.md"]))
        .await
        .expect("discard");

    assert_eq!(read(&repo, "README.md").await, "staged edit\n");
    assert_eq!(status(&repo).await, "M  README.md\n");
}

#[tokio::test]
async fn changes_group_restores_a_deleted_file() {
    let repo = init_repo().await;
    tokio::fs::remove_file(repo.join("README.md"))
        .await
        .unwrap();

    discard_files(&repo, DiscardGroup::Changes, &paths(&["README.md"]))
        .await
        .expect("discard");

    assert_eq!(read(&repo, "README.md").await, "seed\n");
}

#[tokio::test]
async fn staged_group_resets_index_and_worktree_to_head() {
    let repo = init_repo().await;
    write(&repo, "README.md", "edit\n").await;
    run_git(&repo, &["add", "README.md"]).await;

    discard_files(&repo, DiscardGroup::Staged, &paths(&["README.md"]))
        .await
        .expect("discard");

    assert_eq!(read(&repo, "README.md").await, "seed\n");
    assert_eq!(status(&repo).await, "");
}

#[tokio::test]
async fn staged_group_removes_a_newly_added_file_and_keeps_siblings() {
    let repo = init_repo().await;
    write(&repo, "new.txt", "new\n").await;
    write(&repo, "kept.txt", "kept\n").await;
    run_git(&repo, &["add", "new.txt", "kept.txt"]).await;
    write(&repo, "README.md", "edit\n").await;
    run_git(&repo, &["add", "README.md"]).await;

    discard_files(
        &repo,
        DiscardGroup::Staged,
        &paths(&["new.txt", "README.md"]),
    )
    .await
    .expect("discard");

    assert!(!repo.join("new.txt").exists());
    assert_eq!(read(&repo, "README.md").await, "seed\n");
    assert_eq!(status(&repo).await, "A  kept.txt\n");
}

#[tokio::test]
async fn untracked_group_deletes_the_file_and_not_its_sibling() {
    let repo = init_repo().await;
    write(&repo, "dir/gone.txt", "x\n").await;
    write(&repo, "dir/stays.txt", "y\n").await;

    discard_files(&repo, DiscardGroup::Untracked, &paths(&["dir/gone.txt"]))
        .await
        .expect("discard");

    assert!(!repo.join("dir/gone.txt").exists());
    assert_eq!(read(&repo, "dir/stays.txt").await, "y\n");
}

#[tokio::test]
async fn untracked_group_ignores_a_file_that_is_already_gone() {
    let repo = init_repo().await;

    discard_files(&repo, DiscardGroup::Untracked, &paths(&["vanished.txt"]))
        .await
        .expect("already gone is success");
}

#[tokio::test]
async fn unsafe_paths_are_refused_and_nothing_is_touched() {
    let repo = init_repo().await;
    write(&repo, "mine.txt", "mine\n").await;
    let outside = crate::test_scratch::path(format!("refract-outside-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&outside).await.unwrap();
    tokio::fs::write(outside.join("victim.txt"), "victim\n")
        .await
        .unwrap();
    let absolute = outside.join("victim.txt").to_string_lossy().into_owned();

    for bad in ["../x.txt", "-rf", absolute.as_str(), ""] {
        for group in [
            DiscardGroup::Changes,
            DiscardGroup::Staged,
            DiscardGroup::Untracked,
        ] {
            let result = discard_files(&repo, group, &paths(&["mine.txt", bad])).await;
            assert!(result.is_err(), "{bad:?} must be refused for {group:?}");
        }
    }

    assert_eq!(read(&repo, "mine.txt").await, "mine\n");
    assert_eq!(
        tokio::fs::read_to_string(outside.join("victim.txt"))
            .await
            .unwrap(),
        "victim\n"
    );
}

#[tokio::test]
async fn untracked_group_refuses_a_tracked_file() {
    let repo = init_repo().await;

    let result = discard_files(&repo, DiscardGroup::Untracked, &paths(&["README.md"])).await;

    assert!(result.is_err());
    assert_eq!(read(&repo, "README.md").await, "seed\n");
}

#[tokio::test]
async fn a_conflicted_file_is_refused_in_every_group() {
    let repo = init_repo().await;
    run_git(&repo, &["checkout", "-q", "-b", "other"]).await;
    write(&repo, "README.md", "other side\n").await;
    run_git(&repo, &["commit", "-q", "-am", "other"]).await;
    run_git(&repo, &["checkout", "-q", "main"]).await;
    write(&repo, "README.md", "main side\n").await;
    run_git(&repo, &["commit", "-q", "-am", "main"]).await;
    let merge = git_raw(&repo, &["merge", "other"], None).await;
    assert_ne!(merge.code, 0, "the merge must conflict");
    let before = read(&repo, "README.md").await;

    for group in [
        DiscardGroup::Changes,
        DiscardGroup::Staged,
        DiscardGroup::Untracked,
    ] {
        let result = discard_files(&repo, group, &paths(&["README.md"])).await;
        assert!(
            result.is_err(),
            "conflicted file must be refused for {group:?}"
        );
    }

    assert_eq!(read(&repo, "README.md").await, before);
    assert!(status(&repo).await.starts_with("UU README.md"));
}

#[tokio::test]
async fn a_staged_rename_is_refused_from_either_half_and_nothing_changes() {
    let repo = init_repo().await;
    run_git(&repo, &["mv", "README.md", "MOVED.md"]).await;
    let before = status(&repo).await;
    assert!(before.starts_with("R  README.md -> MOVED.md"), "{before}");

    for half in ["MOVED.md", "README.md"] {
        let result = discard_files(&repo, DiscardGroup::Staged, &paths(&[half])).await;
        assert!(result.is_err(), "{half} is half of a rename");
    }

    assert_eq!(read(&repo, "MOVED.md").await, "seed\n");
    assert_eq!(status(&repo).await, before);
}

#[tokio::test]
async fn a_plain_staged_add_is_not_mistaken_for_a_rename() {
    let repo = init_repo().await;
    write(&repo, "new.txt", "brand new\n").await;
    run_git(&repo, &["add", "new.txt"]).await;

    discard_files(&repo, DiscardGroup::Staged, &paths(&["new.txt"]))
        .await
        .expect("discard");

    assert!(!repo.join("new.txt").exists());
}

#[tokio::test]
async fn untracked_group_refuses_an_alias_of_a_tracked_file() {
    let repo = init_repo().await;

    let result = discard_files(&repo, DiscardGroup::Untracked, &paths(&["README.md."])).await;

    // On Windows the trailing dot resolves to the tracked file, so the call must refuse; elsewhere
    // the alias names nothing and there is nothing to delete.
    #[cfg(windows)]
    assert!(result.is_err());
    let _ = result;
    assert_eq!(read(&repo, "README.md").await, "seed\n");
}

#[tokio::test]
async fn untracked_group_refuses_an_ignored_file() {
    let repo = init_repo().await;
    write(&repo, ".gitignore", "secret.txt\n").await;
    write(&repo, "secret.txt", "keep me\n").await;

    let result = discard_files(&repo, DiscardGroup::Untracked, &paths(&["secret.txt"])).await;

    assert!(result.is_err());
    assert_eq!(read(&repo, "secret.txt").await, "keep me\n");
}

#[tokio::test]
async fn paths_inside_the_git_directory_are_refused_in_every_group() {
    let repo = init_repo().await;
    write(&repo, ".git/hooks/x", "hook\n").await;

    for bad in [
        ".git/hooks/x",
        ".GIT/hooks/x",
        ".git./hooks/x",
        "dir/.git/x",
    ] {
        for group in [
            DiscardGroup::Changes,
            DiscardGroup::Staged,
            DiscardGroup::Untracked,
        ] {
            let result = discard_files(&repo, group, &paths(&[bad])).await;
            assert!(result.is_err(), "{bad:?} must be refused for {group:?}");
        }
    }

    assert_eq!(read(&repo, ".git/hooks/x").await, "hook\n");
}

#[test]
fn only_the_three_discardable_groups_parse() {
    assert_eq!(DiscardGroup::parse("changes"), Some(DiscardGroup::Changes));
    assert_eq!(DiscardGroup::parse("staged"), Some(DiscardGroup::Staged));
    assert_eq!(
        DiscardGroup::parse("untracked"),
        Some(DiscardGroup::Untracked)
    );
    assert_eq!(DiscardGroup::parse("conflicts"), None);
    assert_eq!(DiscardGroup::parse(""), None);
}

#[tokio::test]
async fn a_symlink_out_of_the_worktree_is_refused_and_its_target_survives() {
    let repo = init_repo().await;
    let outside = crate::test_scratch::path(format!("refract-link-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&outside).await.unwrap();
    tokio::fs::write(outside.join("victim.txt"), "victim\n")
        .await
        .unwrap();
    // Creating a symlink needs a privilege on Windows; without it there is nothing to test.
    if !try_symlink(&outside.join("victim.txt"), &repo.join("link.txt"), false)
        || !try_symlink(&outside, &repo.join("linkdir"), true)
    {
        return;
    }

    for relative in ["link.txt", "linkdir/victim.txt"] {
        let result = discard_files(&repo, DiscardGroup::Untracked, &paths(&[relative])).await;
        assert!(result.is_err(), "{relative} must be refused");
    }

    assert_eq!(
        tokio::fs::read_to_string(outside.join("victim.txt"))
            .await
            .unwrap(),
        "victim\n"
    );
}

#[cfg(unix)]
fn try_symlink(target: &Path, link: &Path, _is_dir: bool) -> bool {
    std::os::unix::fs::symlink(target, link).is_ok()
}

#[cfg(windows)]
fn try_symlink(target: &Path, link: &Path, is_dir: bool) -> bool {
    if is_dir {
        std::os::windows::fs::symlink_dir(target, link).is_ok()
    } else {
        std::os::windows::fs::symlink_file(target, link).is_ok()
    }
}
