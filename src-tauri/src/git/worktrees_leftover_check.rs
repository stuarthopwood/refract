// Per-leftover facts for the Leftover worktrees list: size from a bounded walk, and whether
// removing it would lose work. Work is asked of git through the delete-check helpers, never `fs.stat`.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::worktree_delete_check::{delete_check, delete_check_for_missing_worktree};
use super::worktree_validity::is_worktree_registered;

/// What the list row and the Remove confirmation need to know about one leftover.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LeftoverCheck {
    /// `None` when the size cannot be read cheaply (unreadable, too large, too slow, or a link).
    pub size_bytes: Option<u64>,
    pub has_uncommitted_work: bool,
    pub has_unpushed_work: bool,
}

/// A walk past either bound reports `None` rather than a partial total that looks complete.
const MAX_WALK_ENTRIES: u64 = 200_000;
const MAX_WALK_TIME: Duration = Duration::from_secs(5);

// Tests get a far longer git budget: a git start stalls for seconds under a parallel `cargo test`
// on Windows (same cure as #476).
const WORK_CHECK_BOUND: Duration = if cfg!(test) {
    Duration::from_secs(600)
} else {
    crate::fs::worktree_access::READER_TIMEOUT
};

struct WalkBudget {
    entries_left: u64,
    deadline: Instant,
}

impl WalkBudget {
    /// False once either bound is spent.
    fn spend(&mut self) -> bool {
        if self.entries_left == 0 || Instant::now() >= self.deadline {
            return false;
        }
        self.entries_left -= 1;
        true
    }
}

/// Sum of file sizes under `root`, never following a link or junction (they count as nothing and
/// are not entered). `None` when `root` is itself a link or anything unreadable or over budget.
fn walk_size(root: &Path, budget: &mut WalkBudget) -> Option<u64> {
    if std::fs::symlink_metadata(root)
        .ok()?
        .file_type()
        .is_symlink()
    {
        return None;
    }
    let mut total = 0u64;
    let mut pending: Vec<PathBuf> = vec![root.to_path_buf()];
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(&dir).ok()? {
            if !budget.spend() {
                return None;
            }
            let entry = entry.ok()?;
            let meta = entry.metadata().ok()?;
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                pending.push(entry.path());
            } else {
                total = total.saturating_add(meta.len());
            }
        }
    }
    Some(total)
}

/// Size of a leftover folder in bytes, off the async threads; `None` when unavailable.
pub async fn folder_size(path: &Path) -> Option<u64> {
    let path = path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        walk_size(
            &path,
            &mut WalkBudget {
                entries_left: MAX_WALK_ENTRIES,
                deadline: Instant::now() + MAX_WALK_TIME,
            },
        )
    })
    .await
    .ok()
    .flatten()
}

async fn folder_has_entries(folder: &Path) -> bool {
    match tokio::fs::read_dir(folder).await {
        Ok(mut entries) => !matches!(entries.next_entry().await, Ok(None)),
        Err(_) => true,
    }
}

/// A registered worktree is asked of git. Any other folder has no git record to vouch for its
/// content, so a non-empty one counts as uncommitted work. A check that fails or times out counts
/// as work too, so Remove asks first rather than guessing.
pub async fn check_folder(repo: &Path, folder: &Path) -> LeftoverCheck {
    let size_bytes = folder_size(folder).await;
    let has_git_entry = tokio::fs::symlink_metadata(folder.join(".git"))
        .await
        .is_ok();
    if has_git_entry && is_worktree_registered(repo, folder).await {
        let (has_uncommitted_work, has_unpushed_work) =
            match tokio::time::timeout(WORK_CHECK_BOUND, delete_check(folder)).await {
                Ok(Ok(check)) => (check.uncommitted_files > 0, check.unpushed_commits > 0),
                _ => (true, true),
            };
        return LeftoverCheck {
            size_bytes,
            has_uncommitted_work,
            has_unpushed_work,
        };
    }
    LeftoverCheck {
        size_bytes,
        has_uncommitted_work: folder_has_entries(folder).await,
        has_unpushed_work: false,
    }
}

/// A branch has no folder: the size is `None` and only unpushed commits can be lost.
pub async fn check_branch(repo: &Path, branch: &str) -> LeftoverCheck {
    let has_unpushed_work = match tokio::time::timeout(
        WORK_CHECK_BOUND,
        delete_check_for_missing_worktree(repo, branch),
    )
    .await
    {
        Ok(Ok(check)) => check.unpushed_commits > 0,
        _ => true,
    };
    LeftoverCheck {
        size_bytes: None,
        has_uncommitted_work: false,
        has_unpushed_work,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::test_support::{init_repo_with_origin, run_git};
    use crate::git::worktrees::{add_worktree_with_generated_name, worktrees_root};

    fn budget(entries_left: u64) -> WalkBudget {
        WalkBudget {
            entries_left,
            deadline: Instant::now() + Duration::from_secs(60),
        }
    }

    fn scratch_dir(label: &str) -> PathBuf {
        let dir =
            crate::test_scratch::path(format!("refract-leftover-{label}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn walk_size_sums_nested_files() {
        let dir = scratch_dir("sum");
        std::fs::create_dir_all(dir.join("a/b")).unwrap();
        std::fs::write(dir.join("top.txt"), [0u8; 10]).unwrap();
        std::fs::write(dir.join("a/mid.txt"), [0u8; 20]).unwrap();
        std::fs::write(dir.join("a/b/deep.txt"), [0u8; 30]).unwrap();
        assert_eq!(walk_size(&dir, &mut budget(100)), Some(60));
    }

    #[test]
    fn walk_size_is_none_for_a_missing_folder_and_for_an_exhausted_budget() {
        let dir = scratch_dir("bounds");
        std::fs::write(dir.join("one.txt"), b"1").unwrap();
        std::fs::write(dir.join("two.txt"), b"2").unwrap();
        assert_eq!(walk_size(&dir.join("missing"), &mut budget(100)), None);
        assert_eq!(walk_size(&dir, &mut budget(1)), None);
        let expired = WalkBudget {
            entries_left: 100,
            deadline: Instant::now() - Duration::from_secs(1),
        };
        assert_eq!(walk_size(&dir, &mut { expired }), None);
    }

    /// A junction to a big folder must count as nothing and never be entered. Skips only when a
    /// junction can't be created locally; under CI that is a failure.
    #[tokio::test]
    async fn folder_size_does_not_follow_a_junction() {
        let outside = scratch_dir("outside");
        std::fs::write(outside.join("big.bin"), vec![0u8; 5000]).unwrap();
        let folder = scratch_dir("junction-host");
        std::fs::write(folder.join("own.txt"), [0u8; 7]).unwrap();
        let junction = folder.join("link");
        let status = tokio::process::Command::new("cmd")
            .args([
                "/C",
                "mklink",
                "/J",
                &junction.to_string_lossy(),
                &outside.to_string_lossy(),
            ])
            .status()
            .await;
        let is_ci = std::env::var("CI").is_ok();
        match status {
            Ok(status) if status.success() => {}
            _ if is_ci => panic!("could not create a junction under CI; the test must not skip"),
            _ => {
                eprintln!("skipping junction test: could not create a junction");
                return;
            }
        }
        assert_eq!(folder_size(&folder).await, Some(7));
        assert_eq!(folder_size(&junction).await, None, "a link root is refused");
    }

    async fn pushed_repo() -> (PathBuf, PathBuf) {
        let (repo, origin) = init_repo_with_origin().await;
        run_git(&repo, &["push", "-q", "origin", "main"]).await;
        (repo, origin)
    }

    #[tokio::test]
    async fn a_clean_pushed_worktree_has_no_work_and_a_dirty_one_has_uncommitted_work() {
        let (repo, _origin) = pushed_repo().await;
        let added = add_worktree_with_generated_name(
            &repo,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted,
        )
        .await
        .expect("create worktree");

        let clean = check_folder(&repo, &added.worktree_path).await;
        assert!(!clean.has_uncommitted_work);
        assert!(!clean.has_unpushed_work);
        assert!(clean.size_bytes.is_some_and(|size| size > 0));

        tokio::fs::write(added.worktree_path.join("wip.txt"), b"hi")
            .await
            .unwrap();
        let dirty = check_folder(&repo, &added.worktree_path).await;
        assert!(dirty.has_uncommitted_work);
        assert!(!dirty.has_unpushed_work);
    }

    #[tokio::test]
    async fn a_worktree_with_a_local_commit_has_unpushed_work() {
        let (repo, _origin) = pushed_repo().await;
        let added = add_worktree_with_generated_name(
            &repo,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted,
        )
        .await
        .expect("create worktree");
        tokio::fs::write(added.worktree_path.join("new.txt"), b"x")
            .await
            .unwrap();
        run_git(&added.worktree_path, &["add", "."]).await;
        run_git(&added.worktree_path, &["commit", "-q", "-m", "local"]).await;

        let check = check_folder(&repo, &added.worktree_path).await;

        assert!(check.has_unpushed_work);
        assert!(!check.has_uncommitted_work);
    }

    #[tokio::test]
    async fn an_unregistered_folder_is_work_only_when_it_holds_something() {
        let (repo, _origin) = pushed_repo().await;
        let root = worktrees_root(&repo);
        let empty = root.join("empty-folder");
        let full = root.join("full-folder");
        tokio::fs::create_dir_all(&empty).await.unwrap();
        tokio::fs::create_dir_all(&full).await.unwrap();
        tokio::fs::write(full.join("note.txt"), b"keep me")
            .await
            .unwrap();

        let empty_check = check_folder(&repo, &empty).await;
        let full_check = check_folder(&repo, &full).await;

        assert!(!empty_check.has_uncommitted_work);
        assert_eq!(empty_check.size_bytes, Some(0));
        assert!(full_check.has_uncommitted_work);
        assert!(!full_check.has_unpushed_work);
        assert_eq!(full_check.size_bytes, Some(7));
    }

    #[tokio::test]
    async fn a_branch_is_work_only_when_it_has_commits_no_remote_holds() {
        let (repo, _origin) = pushed_repo().await;
        run_git(&repo, &["branch", "calm-lynx", "main"]).await;
        run_git(&repo, &["branch", "swift-heron", "main"]).await;
        run_git(&repo, &["checkout", "-q", "swift-heron"]).await;
        tokio::fs::write(repo.join("extra.txt"), b"x")
            .await
            .unwrap();
        run_git(&repo, &["add", "."]).await;
        run_git(&repo, &["commit", "-q", "-m", "extra"]).await;
        run_git(&repo, &["checkout", "-q", "main"]).await;

        let merged = check_branch(&repo, "calm-lynx").await;
        let ahead = check_branch(&repo, "swift-heron").await;

        assert!(!merged.has_unpushed_work);
        assert!(!merged.has_uncommitted_work);
        assert_eq!(merged.size_bytes, None);
        assert!(ahead.has_unpushed_work);
    }
}
