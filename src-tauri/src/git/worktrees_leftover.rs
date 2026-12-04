// Read-only scan for what Refract left behind under a Project: worktree folders and generated-name
// branches that no Session owns. Nothing here deletes; the decision logic is pure, `scan_project`
// only reads the folder listing and two git lists.

use std::collections::HashSet;
use std::path::Path;
use std::time::{Duration, SystemTime};

use super::git::{git, GitError};
use super::worktree_in_flight::names_in;
use super::worktree_validity::comparable_path;
use super::worktrees::{list_branches, worktrees_root, ADJECTIVES, NOUNS};

/// Borrowed so `find_leftovers` stays pure and testable without a repo or folder on disk.
pub struct LeftoverInput<'a> {
    pub root: &'a Path,
    /// Names of the directories directly under `root` (links are not directories here).
    pub folder_names: &'a [String],
    /// The `worktreePath` of every Session row of the Project.
    pub session_worktree_paths: &'a [String],
    pub session_branches: &'a [String],
    pub checked_out_branches: &'a [String],
    pub branches: &'a [String],
}

/// Names, not paths: the caller joins them under the worktrees root it already checked, so a name
/// can never point outside it by itself. Sorted for a stable list.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct LeftoverScan {
    pub folders: Vec<String>,
    pub branches: Vec<String>,
}

fn all_digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())
}

/// Only names Refract generates are offered, so a developer's own branches are never listed for
/// removal. Shapes: `<adjective>-<noun>` from the generated lists, or `pr-<n>` with an optional `-<k>`.
fn has_generated_shape(name: &str) -> bool {
    if let Some(rest) = name.strip_prefix("pr-") {
        let (number, suffix) = match rest.split_once('-') {
            Some((number, suffix)) => (number, Some(suffix)),
            None => (rest, None),
        };
        return all_digits(number) && suffix.is_none_or(all_digits);
    }
    name.split_once('-')
        .is_some_and(|(adjective, noun)| ADJECTIVES.contains(&adjective) && NOUNS.contains(&noun))
}

/// Folders no Session row points at, and generated-shape branches that no Session owns and no
/// worktree has checked out. Folders match by whole path (`comparable_path`), never by prefix, so
/// `amber-otter-2` is not owned by a Session at `amber-otter`.
pub fn find_leftovers(input: &LeftoverInput<'_>) -> LeftoverScan {
    let owned_paths: HashSet<String> = input
        .session_worktree_paths
        .iter()
        .map(|path| comparable_path(path))
        .collect();
    let mut folders: Vec<String> = input
        .folder_names
        .iter()
        .filter(|name| {
            !owned_paths.contains(&comparable_path(&input.root.join(name).to_string_lossy()))
        })
        .cloned()
        .collect();
    folders.sort();

    // Git ref names are case-sensitive, but a Windows ref file is not: compare lower-cased so an
    // owned or checked-out branch is never offered for removal.
    let kept: HashSet<String> = input
        .session_branches
        .iter()
        .chain(input.checked_out_branches)
        .map(|branch| branch.to_lowercase())
        .collect();
    let mut branches: Vec<String> = input
        .branches
        .iter()
        .filter(|branch| has_generated_shape(branch) && !kept.contains(&branch.to_lowercase()))
        .cloned()
        .collect();
    branches.sort();

    LeftoverScan { folders, branches }
}

/// Git refuses to delete a branch any worktree has checked out, so these are never offered.
/// Read from `git worktree list --porcelain` `branch refs/heads/<name>` lines (main worktree included).
pub(crate) fn parse_checked_out_branches(porcelain: &str) -> Vec<String> {
    porcelain
        .lines()
        .filter_map(|line| line.strip_prefix("branch refs/heads/"))
        .map(str::to_string)
        .collect()
}

/// A folder younger than this may be a Session still being made, so it is never offered. Tests
/// create their fixtures just before scanning, so the bound is off there (same cure as #476).
pub const MIN_FOLDER_AGE: Duration = if cfg!(test) {
    Duration::ZERO
} else {
    Duration::from_secs(60)
};

/// Newest modification time of `folder` and its direct children; `None` when unreadable. A create
/// writes children (`.git`, checked-out files) without always touching the folder's own mtime.
async fn newest_mtime(folder: &Path) -> Option<SystemTime> {
    let mut newest = tokio::fs::metadata(folder).await.ok()?.modified().ok()?;
    let mut entries = tokio::fs::read_dir(folder).await.ok()?;
    while let Ok(Some(entry)) = entries.next_entry().await {
        if let Some(modified) = entry.metadata().await.ok().and_then(|m| m.modified().ok()) {
            newest = newest.max(modified);
        }
    }
    Some(newest)
}

/// True when the folder's age cannot be shown to be at least `min_age`: unreadable counts as young.
async fn is_young(folder: &Path, min_age: Duration) -> bool {
    match newest_mtime(folder).await {
        Some(newest) => SystemTime::now()
            .duration_since(newest)
            .is_ok_and(|age| age < min_age),
        None => true,
    }
}

/// Scans one Project. `Err` when git cannot list its branches or worktrees, so the caller never
/// reads a failed scan as "nothing left over". A missing worktrees root is an empty folder list.
/// Names a Session create is making right now, and folders younger than `min_age`, are left out.
pub async fn scan_project(
    repo: &Path,
    session_worktree_paths: &[String],
    session_branches: &[String],
    min_age: Duration,
) -> Result<LeftoverScan, GitError> {
    let root = worktrees_root(repo);
    let mut folder_names = Vec::new();
    match tokio::fs::read_dir(&root).await {
        Ok(mut entries) => {
            while let Some(entry) = entries.next_entry().await? {
                let is_dir = entry.file_type().await.is_ok_and(|kind| kind.is_dir());
                if let (true, Some(name)) = (is_dir, entry.file_name().to_str()) {
                    folder_names.push(name.to_string());
                }
            }
        }
        Err(err) if crate::store::atomic_json::is_enoent(&err) => {}
        Err(err) => return Err(err.into()),
    }
    let branches = list_branches(repo).await?;
    let porcelain = git(repo, &["worktree", "list", "--porcelain"]).await?;
    let checked_out_branches = parse_checked_out_branches(&porcelain);
    let mut scan = find_leftovers(&LeftoverInput {
        root: &root,
        folder_names: &folder_names,
        session_worktree_paths,
        session_branches,
        checked_out_branches: &checked_out_branches,
        branches: &branches,
    });
    if !min_age.is_zero() {
        let mut settled = Vec::with_capacity(scan.folders.len());
        for name in scan.folders {
            if !is_young(&root.join(&name), min_age).await {
                settled.push(name);
            }
        }
        scan.folders = settled;
    }
    // Read after the listings: a create that started before them is still held here, so its
    // half-made folder or branch is never taken for abandoned.
    let creating: HashSet<String> = names_in(repo)
        .into_iter()
        .map(|name| name.to_lowercase())
        .collect();
    scan.folders
        .retain(|name| !creating.contains(&name.to_lowercase()));
    scan.branches
        .retain(|name| !creating.contains(&name.to_lowercase()));
    Ok(scan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::test_support::{init_repo, run_git};
    use crate::git::worktree_in_flight::begin;
    use crate::git::worktrees::add_worktree_with_generated_name;

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| item.to_string()).collect()
    }

    struct Case {
        label: &'static str,
        folders: &'static [&'static str],
        session_paths: &'static [&'static str],
        expected_folders: &'static [&'static str],
    }

    #[test]
    fn folders_are_leftover_only_when_no_session_path_matches_the_whole_folder() {
        let root = Path::new("C:/work/pinion-worktrees/app");
        let cases = [
            Case {
                label: "an unowned folder is leftover",
                folders: &["amber-otter"],
                session_paths: &[],
                expected_folders: &["amber-otter"],
            },
            Case {
                label: "an owned folder is not",
                folders: &["amber-otter"],
                session_paths: &["C:/work/pinion-worktrees/app/amber-otter"],
                expected_folders: &[],
            },
            Case {
                label: "a sibling whose name starts with an owned name is still leftover",
                folders: &["amber-otter", "amber-otter-2"],
                session_paths: &["C:/work/pinion-worktrees/app/amber-otter"],
                expected_folders: &["amber-otter-2"],
            },
            Case {
                label: "case and separator differences still match the owner",
                folders: &["amber-otter"],
                session_paths: &["c:\\WORK\\Pinion-Worktrees\\app\\Amber-Otter"],
                expected_folders: &[],
            },
            Case {
                label: "dot-dot segments in the stored path still match",
                folders: &["amber-otter"],
                session_paths: &["C:/work/repo/../pinion-worktrees/app/amber-otter"],
                expected_folders: &[],
            },
            Case {
                label: "a session in another root does not own the folder",
                folders: &["amber-otter"],
                session_paths: &["C:/work/pinion-worktrees/other/amber-otter"],
                expected_folders: &["amber-otter"],
            },
            Case {
                label: "human-named folders are listed too, sorted",
                folders: &["zeta", "my-notes"],
                session_paths: &[],
                expected_folders: &["my-notes", "zeta"],
            },
        ];
        for case in cases {
            let folder_names = strings(case.folders);
            let session_paths = strings(case.session_paths);
            let scan = find_leftovers(&LeftoverInput {
                root,
                folder_names: &folder_names,
                session_worktree_paths: &session_paths,
                session_branches: &[],
                checked_out_branches: &[],
                branches: &[],
            });
            assert_eq!(
                scan.folders,
                strings(case.expected_folders),
                "{}",
                case.label
            );
        }
    }

    #[test]
    fn only_generated_shape_branches_are_offered() {
        let branches = strings(&[
            "amber-otter",
            "swift-heron",
            "pr-7",
            "pr-7-2",
            "pr-123-45",
            "main",
            "feature/login",
            "amber-unicorn",
            "unicorn-otter",
            "amber-otter-extra",
            "amber",
            "pr-",
            "pr-x",
            "pr-7-",
            "pr-7-2-3",
            "pr-7-x",
            "Amber-Otter",
        ]);
        let scan = find_leftovers(&LeftoverInput {
            root: Path::new("C:/work/pinion-worktrees/app"),
            folder_names: &[],
            session_worktree_paths: &[],
            session_branches: &[],
            checked_out_branches: &[],
            branches: &branches,
        });
        assert_eq!(
            scan.branches,
            strings(&["amber-otter", "pr-123-45", "pr-7", "pr-7-2", "swift-heron"])
        );
    }

    #[test]
    fn a_branch_a_session_owns_or_a_worktree_has_checked_out_is_never_offered() {
        let branches = strings(&["amber-otter", "swift-heron", "calm-lynx", "pr-9"]);
        let session_branches = strings(&["Amber-Otter"]);
        let checked_out = strings(&["swift-heron"]);
        let scan = find_leftovers(&LeftoverInput {
            root: Path::new("C:/work/pinion-worktrees/app"),
            folder_names: &[],
            session_worktree_paths: &[],
            session_branches: &session_branches,
            checked_out_branches: &checked_out,
            branches: &branches,
        });
        assert_eq!(scan.branches, strings(&["calm-lynx", "pr-9"]));
    }

    #[test]
    fn checked_out_branches_come_from_the_branch_lines_only() {
        let porcelain = "worktree C:/repo\nHEAD abc\nbranch refs/heads/main\n\n\
                         worktree C:/wt/amber-otter\nHEAD def\nbranch refs/heads/feature/x\n\n\
                         worktree C:/wt/detached\nHEAD 123\ndetached\n";
        assert_eq!(
            parse_checked_out_branches(porcelain),
            strings(&["main", "feature/x"])
        );
    }

    #[tokio::test]
    async fn scan_project_finds_an_unowned_folder_and_branch_but_not_a_live_session() {
        let repo = init_repo().await;
        let owned = add_worktree_with_generated_name(
            &repo,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted,
        )
        .await
        .expect("create worktree");
        let root = worktrees_root(&repo);
        let orphan_folder = root.join("quiet-owl");
        tokio::fs::create_dir_all(&orphan_folder).await.unwrap();
        tokio::fs::write(root.join("a-file.txt"), b"x")
            .await
            .unwrap();
        run_git(&repo, &["branch", "calm-lynx", "main"]).await;
        run_git(&repo, &["branch", "human/topic", "main"]).await;

        let scan = scan_project(
            &repo,
            &[owned.worktree_path.to_string_lossy().into_owned()],
            std::slice::from_ref(&owned.branch),
            Duration::ZERO,
        )
        .await
        .expect("scan");

        assert_eq!(scan.folders, strings(&["quiet-owl"]));
        assert_eq!(scan.branches, strings(&["calm-lynx"]));
    }

    #[tokio::test]
    async fn scan_project_reports_a_registered_worktree_without_a_session_as_a_folder_not_a_branch()
    {
        let repo = init_repo().await;
        let unowned = add_worktree_with_generated_name(
            &repo,
            "main",
            crate::git::repo_trust::RepoTrust::Trusted,
        )
        .await
        .expect("create worktree");

        let scan = scan_project(&repo, &[], &[], Duration::ZERO)
            .await
            .expect("scan");

        let name = unowned.worktree_path.file_name().unwrap().to_string_lossy();
        assert_eq!(scan.folders, vec![name.to_string()]);
        assert!(
            scan.branches.is_empty(),
            "its branch is checked out, so it is not offered"
        );
    }

    #[tokio::test]
    async fn scan_project_without_a_worktrees_root_is_empty() {
        let repo = init_repo().await;
        let scan = scan_project(&repo, &[], &[], Duration::ZERO)
            .await
            .expect("scan");
        assert_eq!(scan, LeftoverScan::default());
    }

    #[tokio::test]
    async fn scan_project_leaves_out_a_folder_younger_than_the_minimum_age() {
        let repo = init_repo().await;
        tokio::fs::create_dir_all(worktrees_root(&repo).join("quiet-owl"))
            .await
            .unwrap();

        let young = scan_project(&repo, &[], &[], Duration::from_secs(3600))
            .await
            .expect("scan");
        let aged = scan_project(&repo, &[], &[], Duration::ZERO)
            .await
            .expect("scan");

        assert!(young.folders.is_empty(), "made a moment ago: {young:?}");
        assert_eq!(aged.folders, strings(&["quiet-owl"]));
    }

    #[tokio::test]
    async fn scan_project_leaves_out_a_folder_and_branch_a_live_create_or_delete_holds() {
        let repo = init_repo().await;
        tokio::fs::create_dir_all(worktrees_root(&repo).join("quiet-owl"))
            .await
            .unwrap();
        run_git(&repo, &["branch", "calm-lynx", "main"]).await;
        run_git(&repo, &["branch", "swift-heron", "main"]).await;

        let folder_hold = begin(&repo, "quiet-owl");
        let branch_hold = begin(&repo, "Calm-Lynx");
        let held = scan_project(&repo, &[], &[], Duration::ZERO)
            .await
            .expect("scan");
        drop((folder_hold, branch_hold));
        let released = scan_project(&repo, &[], &[], Duration::ZERO)
            .await
            .expect("scan");

        assert!(held.folders.is_empty(), "held folder: {held:?}");
        assert_eq!(held.branches, strings(&["swift-heron"]));
        assert_eq!(released.folders, strings(&["quiet-owl"]));
        assert_eq!(released.branches, strings(&["calm-lynx", "swift-heron"]));
    }
}
