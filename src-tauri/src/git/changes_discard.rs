// Discard for the Git changes panel (#1839). Unrecoverable by design: every path is validated
// before anything is touched, so one refused path leaves the whole request unapplied.

use std::collections::HashSet;
use std::path::Path;

use super::git::{git, git_raw, GitError, GitErrorCode};
use super::pathspec::validate_pathspec;

/// The groups a discard may target; `conflicts` is deliberately absent (resolve, don't discard).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiscardGroup {
    Changes,
    Staged,
    Untracked,
}

impl DiscardGroup {
    pub fn parse(group: &str) -> Option<Self> {
        match group {
            "changes" => Some(Self::Changes),
            "staged" => Some(Self::Staged),
            "untracked" => Some(Self::Untracked),
            _ => None,
        }
    }
}

// `core.ignorecase=false`: every path comes from git itself, so a path that only matches a tracked
// one case-insensitively is an alias and must not resolve to it.
const GIT_PREFIX: [&str; 5] = [
    "--literal-pathspecs",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.ignorecase=false",
];

fn refuse(message: String) -> GitError {
    GitError::new(GitErrorCode::OutsideWorktree, message)
}

/// Nothing under `.git` is ever a discard target. Windows ignores trailing dots and spaces and
/// has the `GIT~1` short name, so those spellings count as `.git` too.
fn refuse_git_dir(path: &str) -> Result<(), GitError> {
    let is_git_dir = |segment: &str| {
        let name = segment.trim_end_matches(['.', ' ']).to_ascii_lowercase();
        name == ".git" || name == "git~1"
    };
    if path.split(['/', '\\']).any(is_git_dir) {
        return Err(refuse(format!("refused: {path} is inside .git")));
    }
    Ok(())
}

/// Restores or deletes exactly the named FILE paths of `group`; folders are never passed.
pub async fn discard_files(
    worktree_path: &Path,
    group: DiscardGroup,
    paths: &[String],
) -> Result<(), GitError> {
    if paths.is_empty() {
        return Ok(());
    }
    for path in paths {
        validate_pathspec(worktree_path, path)?;
        refuse_git_dir(path)?;
    }
    refuse_unmerged(worktree_path, paths).await?;
    match group {
        DiscardGroup::Changes => restore(worktree_path, &["--worktree"], paths).await,
        DiscardGroup::Staged => discard_staged(worktree_path, paths).await,
        DiscardGroup::Untracked => delete_untracked(worktree_path, paths).await,
    }
}

/// `restore --source=HEAD` would silently resolve a conflict by throwing both sides away.
async fn refuse_unmerged(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    let mut args: Vec<&str> = GIT_PREFIX.to_vec();
    args.extend(["ls-files", "--unmerged", "-z", "--"]);
    args.extend(paths.iter().map(String::as_str));
    let result = git_raw(worktree_path, &args, None).await;
    if result.code != 0 {
        return Err(GitError::new(
            GitErrorCode::GitFailed,
            format!("git ls-files failed: {}", result.stderr.trim()),
        ));
    }
    if !result.stdout.is_empty() {
        return Err(refuse(
            "refused: a conflicted file cannot be discarded".to_string(),
        ));
    }
    Ok(())
}

async fn restore(worktree_path: &Path, flags: &[&str], paths: &[String]) -> Result<(), GitError> {
    let mut args: Vec<&str> = GIT_PREFIX.to_vec();
    args.push("restore");
    args.extend_from_slice(flags);
    args.push("--");
    args.extend(paths.iter().map(String::as_str));
    git(worktree_path, &args).await?;
    Ok(())
}

/// `restore --source=HEAD` cannot name a path HEAD lacks (a newly added file), so those are
/// removed from the index and the worktree with `rm -f` instead. A rename is refused: its
/// added half would be deleted outright while the removed half stayed deleted.
async fn discard_staged(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    refuse_renames(worktree_path, paths).await?;
    let mut args: Vec<&str> = GIT_PREFIX.to_vec();
    args.extend(["ls-tree", "-r", "--name-only", "-z", "HEAD", "--"]);
    args.extend(paths.iter().map(String::as_str));
    let in_head = git(worktree_path, &args).await?;
    let in_head: HashSet<&str> = in_head.split('\0').filter(|p| !p.is_empty()).collect();
    let (existing, added): (Vec<String>, Vec<String>) = paths
        .iter()
        .cloned()
        .partition(|path| in_head.contains(path.as_str()));
    if !existing.is_empty() {
        restore(
            worktree_path,
            &["--staged", "--worktree", "--source=HEAD"],
            &existing,
        )
        .await?;
    }
    if !added.is_empty() {
        let mut args: Vec<&str> = GIT_PREFIX.to_vec();
        args.extend(["rm", "-f", "-q", "--"]);
        args.extend(added.iter().map(String::as_str));
        git(worktree_path, &args).await?;
    }
    Ok(())
}

/// Detection needs the whole index: with a pathspec, git sees only one half of a rename and
/// reports it as a plain add or delete.
async fn refuse_renames(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    let mut args: Vec<&str> = GIT_PREFIX.to_vec();
    args.extend(["diff", "--cached", "-M", "--name-status", "-z", "HEAD"]);
    let listing = git(worktree_path, &args).await?;
    let mut fields = listing.split('\0').filter(|field| !field.is_empty());
    while let Some(status) = fields.next() {
        let halves = if status.starts_with(['R', 'C']) { 2 } else { 1 };
        for _ in 0..halves {
            let Some(path) = fields.next() else { break };
            if halves == 2 && paths.iter().any(|requested| requested == path) {
                return Err(refuse(format!(
                    "refused: {path} is part of a staged rename, which cannot be discarded"
                )));
            }
        }
    }
    Ok(())
}

/// Every path must appear byte-for-byte in git's own untracked listing, so a tracked file, an
/// ignored file or an alias of one (a trailing-dot name on Windows, a differently-cased name on a
/// case-insensitive filesystem) can never be deleted. A path that no longer exists is fine.
async fn require_untracked(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    let mut args: Vec<&str> = GIT_PREFIX.to_vec();
    args.extend(["ls-files", "--others", "--exclude-standard", "-z", "--"]);
    args.extend(paths.iter().map(String::as_str));
    let result = git_raw(worktree_path, &args, None).await;
    if result.code != 0 {
        return Err(GitError::new(
            GitErrorCode::GitFailed,
            format!("git ls-files failed: {}", result.stderr.trim()),
        ));
    }
    let listed: HashSet<&str> = result
        .stdout
        .split('\0')
        .filter(|p| !p.is_empty())
        .collect();
    for path in paths {
        if listed.contains(path.as_str()) {
            continue;
        }
        match tokio::fs::symlink_metadata(worktree_path.join(path)).await {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            _ => return Err(refuse(format!("refused: {path} is not an untracked file"))),
        }
    }
    Ok(())
}

/// Canonicalised containment: a symlink, a folder, or a parent that resolves outside the worktree
/// is refused. `Ok(false)` means the file is already gone.
async fn check_deletable(root: &Path, relative: &str) -> Result<bool, GitError> {
    let target = root.join(relative);
    let metadata = match tokio::fs::symlink_metadata(&target).await {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(err) => return Err(err.into()),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(refuse(format!("refused: {relative} is not a plain file")));
    }
    let parent = target.parent().unwrap_or(root);
    let canonical_parent = tokio::fs::canonicalize(parent).await?;
    if !canonical_parent.starts_with(root) {
        return Err(refuse(format!(
            "refused: {relative} resolves outside the worktree"
        )));
    }
    Ok(true)
}

async fn delete_untracked(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    require_untracked(worktree_path, paths).await?;
    let root = tokio::fs::canonicalize(worktree_path).await?;
    let mut doomed = Vec::with_capacity(paths.len());
    for path in paths {
        if check_deletable(&root, path).await? {
            doomed.push(root.join(path));
        }
    }
    for target in doomed {
        match tokio::fs::remove_file(&target).await {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "changes_discard_tests.rs"]
mod tests;
