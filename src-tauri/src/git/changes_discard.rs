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

const GIT_PREFIX: [&str; 3] = ["--literal-pathspecs", "-c", "core.fsmonitor=false"];

fn refuse(message: String) -> GitError {
    GitError::new(GitErrorCode::OutsideWorktree, message)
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
/// removed from the index and the worktree with `rm -f` instead.
async fn discard_staged(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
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

/// Refuses any path git tracks (an unmerged file is tracked), so `untracked` can never delete
/// committed or conflicted work.
async fn refuse_tracked(worktree_path: &Path, paths: &[String]) -> Result<(), GitError> {
    let mut args: Vec<&str> = GIT_PREFIX.to_vec();
    args.extend(["ls-files", "--cached", "-z", "--"]);
    args.extend(paths.iter().map(String::as_str));
    let result = git_raw(worktree_path, &args, None).await;
    if result.code != 0 {
        return Err(GitError::new(
            GitErrorCode::GitFailed,
            format!("git ls-files failed: {}", result.stderr.trim()),
        ));
    }
    if let Some(tracked) = result.stdout.split('\0').find(|p| !p.is_empty()) {
        return Err(refuse(format!(
            "refused: {tracked} is not an untracked file"
        )));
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
    refuse_tracked(worktree_path, paths).await?;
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
