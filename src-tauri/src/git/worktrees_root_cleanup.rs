// FR-567: once a Project has no Session left, its worktrees root is an empty shell. Only a
// non-recursive `remove_dir` ever runs here, so a root that holds anything survives untouched.

use std::path::Path;

use super::worktrees::worktrees_root;

/// Removes `worktrees_root(repo)` when it is an empty real directory. A root that holds anything,
/// is already gone, or is a link is left alone and is not an error.
pub async fn remove_root_if_empty(repo: &Path) {
    // A repo path with no folder name would resolve the root to the shared parent folder.
    if repo.file_name().is_none() {
        return;
    }
    let root = worktrees_root(repo);
    // `remove_dir` on a junction removes the link whatever it points at, so links are skipped.
    match tokio::fs::symlink_metadata(&root).await {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
        _ => return,
    }
    if let Err(err) = tokio::fs::remove_dir(&root).await {
        // A non-empty root is the expected "leave it" outcome; anything else is worth a trace.
        log::debug!(
            "remove_root_if_empty: left {} in place: {err}",
            root.display()
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo_dir() -> std::path::PathBuf {
        let parent =
            crate::test_scratch::path(format!("refract-root-cleanup-{}", uuid::Uuid::new_v4()));
        let repo = parent.join("app");
        std::fs::create_dir_all(&repo).unwrap();
        repo
    }

    #[tokio::test]
    async fn removes_an_empty_root_and_keeps_its_parent() {
        let repo = repo_dir();
        let root = worktrees_root(&repo);
        std::fs::create_dir_all(&root).unwrap();

        remove_root_if_empty(&repo).await;

        assert!(!root.exists());
        assert!(repo.join("../pinion-worktrees").exists());
    }

    #[tokio::test]
    async fn leaves_a_root_that_still_holds_a_folder_or_a_file() {
        for entry_is_dir in [true, false] {
            let repo = repo_dir();
            let root = worktrees_root(&repo);
            std::fs::create_dir_all(&root).unwrap();
            let entry = root.join("kept");
            if entry_is_dir {
                std::fs::create_dir(&entry).unwrap();
            } else {
                std::fs::write(&entry, b"x").unwrap();
            }

            remove_root_if_empty(&repo).await;

            assert!(entry.exists(), "dir entry: {entry_is_dir}");
        }
    }

    #[tokio::test]
    async fn does_nothing_when_the_root_is_missing() {
        let repo = repo_dir();
        remove_root_if_empty(&repo).await;
        assert!(!worktrees_root(&repo).exists());
        assert!(repo.exists());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn leaves_a_junction_root_and_its_target_alone() {
        let repo = repo_dir();
        let root = worktrees_root(&repo);
        std::fs::create_dir_all(root.parent().unwrap()).unwrap();
        let target = repo.parent().unwrap().join("junction-target");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("keep.txt"), b"mine").unwrap();
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&root)
            .arg(&target)
            .output()
            .expect("run mklink");
        assert!(made.status.success(), "mklink failed: {made:?}");

        remove_root_if_empty(&repo).await;

        assert!(std::fs::symlink_metadata(&root).is_ok(), "the link stays");
        assert!(target.join("keep.txt").exists());
    }
}
