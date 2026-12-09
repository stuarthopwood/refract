// `--porcelain=v2` gives branch and ahead/behind in one call. A partially staged path becomes
// a Staged and a Changes row; `--no-renames` reports a rename as delete plus add.
// `--no-optional-locks` avoids blocking on an agent-held lock; `-z` keeps quoted paths intact.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

use serde::Serialize;

use super::changes_parse::{folder_for, parse_porcelain_v2, GitChangesGroup, ParsedEntry};
use super::changes_score::{parse_numstat_map, score_untracked_file};
use super::diff_stat::DiffStatResult;
use super::git::{git, git_raw, GitError, GitErrorCode};
use super::pathspec::validate_pathspec;
use super::repo_trust::{git_raw_with_stdin_for, RepoTrust};
use super::status::GitStatusMark;

// `--untracked-files=all` lists each file in a new directory, since this panel is a flat list.
const CHANGES_STATUS_GIT_ARGS: &[&str] = &[
    "--literal-pathspecs",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.untrackedCache=false",
    "--no-optional-locks",
    "status",
    "--porcelain=v2",
    "-z",
    "--branch",
    "--untracked-files=all",
    "--ignore-submodules=all",
];

/// How long each git call and the whole read may take.
#[derive(Debug, Clone, Copy)]
struct ChangesStatusBudgets {
    status: Duration,
    diff: Duration,
    /// In-flight work is dropped past it.
    overall: Duration,
}

const PRODUCTION_BUDGETS: ChangesStatusBudgets = ChangesStatusBudgets {
    status: Duration::from_secs(10),
    diff: Duration::from_secs(5),
    overall: Duration::from_secs(10),
};
// Tests get longer budgets: a parallel `cargo test` run on Windows can push the git spawns past 10 s (#2813).
const TEST_BUDGETS: ChangesStatusBudgets = ChangesStatusBudgets {
    status: Duration::from_secs(60),
    diff: Duration::from_secs(30),
    overall: Duration::from_secs(60),
};
const BUDGETS: ChangesStatusBudgets = if cfg!(test) {
    TEST_BUDGETS
} else {
    PRODUCTION_BUDGETS
};

/// Why `read_changes_status` gave no snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChangesStatusError {
    /// The status read or the whole call ran past its budget.
    TimedOut,
    /// Not a repository, missing worktree, git failed, or output too large.
    Unavailable,
}

/// Matches `status.rs`'s own cap.
const STATUS_MAX_BUFFER_BYTES: usize = 32 * 1024 * 1024;
/// Matches `diff_stat.rs`'s own cap.
const MAX_FILES: usize = 200;

/// One path's display state. `folder` is `''` for a top-level entry. `partial` means its counts were not computed.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangesFileEntry {
    pub path: String,
    pub folder: String,
    pub mark: GitStatusMark,
    pub additions: i64,
    pub deletions: i64,
    pub partial: bool,
}

/// The `# branch.ab` counts. Absent when no upstream exists.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AheadBehind {
    pub ahead: i64,
    pub behind: i64,
}

/// The panel's branch line. `base_branch` comes from the caller, not from git status.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangesHeader {
    pub branch: String,
    pub base_branch: String,
    pub ahead_behind: Option<AheadBehind>,
}

/// One of the four panel groups. Each list is sorted by path.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitChangesGroups {
    pub conflicts: Vec<GitChangesFileEntry>,
    pub staged: Vec<GitChangesFileEntry>,
    pub changes: Vec<GitChangesFileEntry>,
    pub untracked: Vec<GitChangesFileEntry>,
}

/// The panel's whole state, returned in one call.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangesSnapshot {
    pub header: GitChangesHeader,
    pub groups: GitChangesGroups,
}

/// Scores each row's counts and sorts each group by path. Runs two numstat calls concurrently.
/// Past `MAX_FILES` distinct paths, the rest get `partial: true` and no score. The cap counts paths,
/// not rows, so a partially staged path (a Staged and a Changes row) is scored in full or not at
/// all, and `changes_summary`'s `partial` agrees with where scoring stopped.
async fn build_groups(
    worktree_path: &Path,
    entries: Vec<ParsedEntry>,
    diff_timeout: Duration,
) -> GitChangesGroups {
    let mut groups = GitChangesGroups::default();
    if entries.is_empty() {
        return groups;
    }

    let (unstaged_result, staged_result) = tokio::join!(
        git_raw(
            worktree_path,
            &[
                "--literal-pathspecs",
                "-c",
                "core.fsmonitor=false",
                "--no-optional-locks",
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--no-renames",
                "--numstat",
                "-z"
            ],
            Some(diff_timeout)
        ),
        git_raw(
            worktree_path,
            &[
                "--literal-pathspecs",
                "-c",
                "core.fsmonitor=false",
                "--no-optional-locks",
                "diff",
                "--cached",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--no-renames",
                "--numstat",
                "-z"
            ],
            Some(diff_timeout)
        ),
    );
    let unstaged_map = if unstaged_result.code == 0 {
        parse_numstat_map(&unstaged_result.stdout)
    } else {
        HashMap::new()
    };
    let staged_map = if staged_result.code == 0 {
        parse_numstat_map(&staged_result.stdout)
    } else {
        HashMap::new()
    };

    for (index, parsed) in entries.into_iter().enumerate() {
        let folder = folder_for(&parsed.path);
        let capped = index >= MAX_FILES;
        for (group, mark) in parsed.groups.iter() {
            let (additions, deletions, partial) = if capped {
                (0, 0, true)
            } else {
                match group {
                    GitChangesGroup::Untracked => {
                        score_untracked_file(worktree_path, &parsed.path).await
                    }
                    GitChangesGroup::Staged => staged_map
                        .get(&parsed.path)
                        .map(|&(a, d)| (a, d, false))
                        .unwrap_or((0, 0, false)),
                    GitChangesGroup::Conflicts | GitChangesGroup::Changes => unstaged_map
                        .get(&parsed.path)
                        .map(|&(a, d)| (a, d, false))
                        .unwrap_or((0, 0, false)),
                }
            };
            let entry = GitChangesFileEntry {
                path: parsed.path.clone(),
                folder: folder.clone(),
                mark,
                additions,
                deletions,
                partial,
            };
            match group {
                GitChangesGroup::Conflicts => groups.conflicts.push(entry),
                GitChangesGroup::Staged => groups.staged.push(entry),
                GitChangesGroup::Changes => groups.changes.push(entry),
                GitChangesGroup::Untracked => groups.untracked.push(entry),
            }
        }
    }
    for list in [
        &mut groups.conflicts,
        &mut groups.staged,
        &mut groups.changes,
        &mut groups.untracked,
    ] {
        list.sort_by(|a, b| a.path.cmp(&b.path));
    }
    groups
}

async fn compute_changes_status(
    worktree_path: &Path,
    base_branch: &str,
    budgets: ChangesStatusBudgets,
) -> Result<GitChangesSnapshot, ChangesStatusError> {
    let result = git_raw(worktree_path, CHANGES_STATUS_GIT_ARGS, Some(budgets.status)).await;
    if result.timed_out() {
        return Err(ChangesStatusError::TimedOut);
    }
    if result.code != 0 || result.stdout.len() > STATUS_MAX_BUFFER_BYTES {
        return Err(ChangesStatusError::Unavailable);
    }
    let (branch, ahead_behind, parsed_entries) = parse_porcelain_v2(&result.stdout);
    let header = GitChangesHeader {
        branch: branch.unwrap_or_default(),
        base_branch: base_branch.to_string(),
        ahead_behind,
    };
    let groups = build_groups(worktree_path, parsed_entries, budgets.diff).await;
    Ok(GitChangesSnapshot { header, groups })
}

/// The panel shows "not available" for either error; `TimedOut` lets callers and tests tell a slow
/// git from a missing repo. Paths come from the registry, never the renderer.
pub async fn read_changes_status(
    worktree_path: &Path,
    base_branch: &str,
) -> Result<GitChangesSnapshot, ChangesStatusError> {
    read_changes_status_with_budgets(worktree_path, base_branch, BUDGETS).await
}

/// The seam tests use to drive a deadline with a tiny budget instead of racing a sleep.
async fn read_changes_status_with_budgets(
    worktree_path: &Path,
    base_branch: &str,
    budgets: ChangesStatusBudgets,
) -> Result<GitChangesSnapshot, ChangesStatusError> {
    if tokio::fs::metadata(worktree_path).await.is_err() {
        return Err(ChangesStatusError::Unavailable);
    }
    tokio::time::timeout(
        budgets.overall,
        compute_changes_status(worktree_path, base_branch, budgets),
    )
    .await
    .unwrap_or(Err(ChangesStatusError::TimedOut))
}

/// The composer pill's count (#2111): distinct paths across the four groups, so a partially staged
/// path counts once. Line counts sum only scored rows. `partial` means paths past `MAX_FILES` went
/// unscored (the same path-based cutoff as `build_groups`); a row's own `partial` also covers an
/// oversized file, which must not read as "200+".
pub fn changes_summary(snapshot: &GitChangesSnapshot) -> DiffStatResult {
    let groups = &snapshot.groups;
    let rows = || {
        groups
            .conflicts
            .iter()
            .chain(&groups.staged)
            .chain(&groups.changes)
            .chain(&groups.untracked)
    };
    let paths: HashSet<&str> = rows().map(|row| row.path.as_str()).collect();
    DiffStatResult {
        files: paths.len() as i64,
        additions: rows().map(|row| row.additions).sum(),
        deletions: rows().map(|row| row.deletions).sum(),
        partial: paths.len() > MAX_FILES,
    }
}

/// `git add --`. `validate_pathspec` checks every path, since callers are not trusted alone.
pub async fn stage_files(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Ok(());
    }
    for path in paths {
        validate_pathspec(worktree_path, path)?;
    }
    let mut args: Vec<&str> = vec![
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "add",
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    git(worktree_path, &args).await?;
    Ok(())
}

/// `git restore --staged --`. Never `--worktree`, which would discard edits.
pub async fn unstage_files(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Ok(());
    }
    for path in paths {
        validate_pathspec(worktree_path, path)?;
    }
    let mut args: Vec<&str> = vec![
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "restore",
        "--staged",
        "--",
    ];
    args.extend(paths.iter().map(String::as_str));
    git(worktree_path, &args).await?;
    Ok(())
}

const HEAD_CHECK_TIMEOUT: Duration = Duration::from_secs(10);

/// The `git commit` arguments; `amend` rewrites HEAD, so the message-only form must also work on an empty index.
pub fn commit_args(amend: bool) -> Vec<&'static str> {
    let mut args = vec![
        "--literal-pathspecs",
        "-c",
        "core.fsmonitor=false",
        "commit",
    ];
    if amend {
        args.push("--amend");
    }
    args.extend(["-F", "-"]);
    args
}

/// `git commit -F -` reads the message from stdin, avoiding argv length limits. Author identity comes from git config.
/// `amend` rewrites HEAD instead of adding a commit and refuses with `no-commits` when HEAD has none.
pub async fn commit(
    trust: RepoTrust,
    worktree_path: &Path,
    message: &str,
    amend: bool,
) -> Result<(), GitError> {
    if amend {
        let head = git_raw(
            worktree_path,
            &["rev-parse", "--verify", "--quiet", "HEAD"],
            Some(HEAD_CHECK_TIMEOUT),
        )
        .await;
        if head.code != 0 {
            return Err(GitError::new(
                GitErrorCode::NoCommits,
                "This branch has no commit to amend.",
            ));
        }
    }
    let args = commit_args(amend);
    // No timeout: killing a commit hook mid-run can leave the repo inconsistent (#464).
    let result =
        git_raw_with_stdin_for(trust, worktree_path, &args, message.as_bytes(), None).await;
    if result.code != 0 {
        let detail = if !result.stderr.trim().is_empty() {
            result.stderr.trim()
        } else {
            result.stdout.trim()
        };
        return Err(GitError::new(
            GitErrorCode::GitFailed,
            format!("git {} failed: {detail}", args.join(" ")),
        ));
    }
    Ok(())
}

#[cfg(test)]
#[path = "changes_status_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "changes_status_timeout_tests.rs"]
mod timeout_tests;
