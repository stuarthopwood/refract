// A throwaway copy of the real index, so `omp commit --dry-run` can stage, unstage and read
// without ever touching what the user staged. `GIT_INDEX_FILE` points git at the copy; the real
// index file is only ever read. `git add -A` still writes blobs into the object store, which is
// harmless: unreferenced objects are pruned by git's own gc.

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::commit_message_secrets::split_secret_paths;
use super::git::{git_raw, git_raw_env, GitError, GitErrorCode, GitRawResult};
use super::git_stream::{git_capped_env, git_stream_env};
use crate::scratch::ScratchDir;

const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// `git add -A` hashes every untracked file, which can take a while on a big worktree.
const ADD_TIMEOUT: Duration = Duration::from_secs(120);
/// Keeps argv under the Windows command-line limit when many paths are unstaged.
const PATHS_PER_COMMAND: usize = 100;
/// What the model is shown at most; a larger diff drops its biggest files first.
pub const MAX_DIFF_BYTES: usize = 200_000;
/// How far past `cap` the diff is buffered, so per-file sizing still works from memory.
const CEILING_FACTOR: usize = 4;
const DIFF_ARGS: [&str; 6] = [
    "diff",
    "--cached",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-renames",
];
const SCRATCH_LABEL: &str = "commit-index";

#[derive(Debug)]
pub enum PrepareError {
    Git(GitError),
    /// Nothing is left to describe once secrets and binary files are withheld.
    NothingToDescribe,
    /// Even the smallest remaining file does not fit under the byte cap, so nothing is sent.
    TooLarge,
}

impl From<GitError> for PrepareError {
    fn from(err: GitError) -> Self {
        Self::Git(err)
    }
}

/// What the temp index holds after `prepare`.
#[derive(Debug, PartialEq, Eq)]
pub struct Prepared {
    /// Worktree-relative secret paths that were withheld.
    pub skipped: Vec<String>,
    pub bytes_sent: usize,
    pub truncated: bool,
}

/// The copy lives in a scratch folder that is deleted whole when this drops.
pub struct TempIndex {
    // Held for its `Drop`, which removes the folder and the index copy inside it.
    _dir: ScratchDir,
    file: PathBuf,
    worktree: PathBuf,
}

impl TempIndex {
    pub async fn create(worktree: &Path) -> Result<Self, GitError> {
        let located = git_raw(
            worktree,
            &["rev-parse", "--git-path", "index"],
            Some(READ_TIMEOUT),
        )
        .await;
        ensure_ok(&located, "rev-parse")?;
        let located = PathBuf::from(located.stdout.trim());
        let real = if located.is_absolute() {
            located
        } else {
            worktree.join(located)
        };
        let dir = ScratchDir::create(SCRATCH_LABEL).await?;
        let file = dir.join("index");
        // A repository with nothing ever staged has no index file; git reads a missing one as empty.
        if tokio::fs::try_exists(&real).await.unwrap_or(false) {
            tokio::fs::copy(&real, &file).await?;
        }
        Ok(Self {
            _dir: dir,
            file,
            worktree: worktree.to_path_buf(),
        })
    }

    pub fn index_file(&self) -> &Path {
        &self.file
    }

    async fn git(&self, args: &[&str], timeout: Duration) -> GitRawResult {
        let index = self.file.to_string_lossy();
        git_raw_env(
            &self.worktree,
            args,
            &[("GIT_INDEX_FILE", index.as_ref())],
            Some(timeout),
        )
        .await
    }

    async fn git_ok(&self, args: &[&str], timeout: Duration) -> Result<String, GitError> {
        let result = self.git(args, timeout).await;
        ensure_ok(&result, args.first().copied().unwrap_or("git"))?;
        Ok(result.stdout)
    }

    async fn staged_paths(&self) -> Result<Vec<String>, GitError> {
        let out = self
            .git_ok(
                &["diff", "--cached", "--name-only", "-z", "--no-renames"],
                READ_TIMEOUT,
            )
            .await?;
        Ok(split_nul(&out).map(str::to_string).collect())
    }

    /// Removes `paths` from the temp index only. Works for new, modified and deleted files, and
    /// before the first commit, where there is no `HEAD` to reset to.
    async fn unstage(&self, paths: &[String]) -> Result<(), GitError> {
        if paths.is_empty() {
            return Ok(());
        }
        let has_head = self
            .git(&["rev-parse", "--verify", "-q", "HEAD"], READ_TIMEOUT)
            .await
            .code
            == 0;
        for chunk in paths.chunks(PATHS_PER_COMMAND) {
            let literal: Vec<String> = chunk.iter().map(|p| format!(":(literal){p}")).collect();
            let mut args: Vec<&str> = if has_head {
                vec!["reset", "-q", "HEAD", "--"]
            } else {
                vec!["rm", "-q", "--cached", "-r", "--ignore-unmatch", "--"]
            };
            args.extend(literal.iter().map(String::as_str));
            self.git_ok(&args, READ_TIMEOUT).await?;
        }
        Ok(())
    }

    /// Stages everything when nothing is staged, then withholds secrets, binary files and, past
    /// `cap`, the largest files.
    pub async fn prepare(&self, cap: usize) -> Result<Prepared, PrepareError> {
        let mut staged = self.staged_paths().await?;
        if staged.is_empty() {
            self.git_ok(&["add", "-A"], ADD_TIMEOUT).await?;
            staged = self.staged_paths().await?;
        }
        let (_, skipped) = split_secret_paths(&staged);
        self.unstage(&skipped).await?;

        let mut remaining = Vec::new();
        let mut oversized = Vec::new();
        let mut binary = Vec::new();
        for stat in self.numstat().await? {
            if stat.binary {
                binary.push(stat.path);
            } else if stat.min_diff_bytes > cap {
                oversized.push(stat.path);
            } else {
                remaining.push(stat.path);
            }
        }
        self.unstage(&binary).await?;
        // Dropped before the diff is read, so a huge change is never buffered whole.
        self.unstage(&oversized).await?;
        if remaining.is_empty() {
            return Err(if oversized.is_empty() {
                PrepareError::NothingToDescribe
            } else {
                PrepareError::TooLarge
            });
        }

        let (bytes_sent, cut) = self.apply_cap(remaining, cap).await?;
        Ok(Prepared {
            skipped,
            bytes_sent,
            truncated: cut || !oversized.is_empty(),
        })
    }

    /// Every staged path with whether git calls it binary (`-` in the numstat counts) and the
    /// fewest bytes its diff can take: each changed line costs at least its marker and newline.
    async fn numstat(&self) -> Result<Vec<FileStat>, GitError> {
        let out = self
            .git_ok(
                &["diff", "--cached", "--numstat", "-z", "--no-renames"],
                READ_TIMEOUT,
            )
            .await?;
        Ok(split_nul(&out)
            .filter_map(|entry| {
                let mut parts = entry.splitn(3, '\t');
                let added = parts.next()?;
                let deleted = parts.next()?;
                let changed =
                    added.parse::<usize>().unwrap_or(0) + deleted.parse::<usize>().unwrap_or(0);
                Some(FileStat {
                    path: parts.next()?.to_string(),
                    binary: added == "-",
                    min_diff_bytes: changed.saturating_mul(2),
                })
            })
            .collect())
    }

    /// At most `limit` bytes of the staged diff, and whether git had more (it is then killed),
    /// so a diff of few but enormous lines is never held whole.
    async fn read_diff(&self, limit: usize) -> Result<(String, bool), GitError> {
        let index = self.file.to_string_lossy();
        let (result, overflowed) = git_capped_env(
            &self.worktree,
            &DIFF_ARGS,
            &[("GIT_INDEX_FILE", index.as_ref())],
            limit,
            Some(READ_TIMEOUT),
        )
        .await;
        ensure_ok(&result, "diff")?;
        Ok((result.stdout, overflowed))
    }

    /// Section sizes of a diff too big to buffer: it is counted as it streams, never stored.
    async fn streamed_section_sizes(&self) -> Result<Vec<usize>, GitError> {
        let index = self.file.to_string_lossy();
        let mut sizer = SectionSizer::new();
        let (result, _) = git_stream_env(
            &self.worktree,
            &DIFF_ARGS,
            &[("GIT_INDEX_FILE", index.as_ref())],
            Some(READ_TIMEOUT),
            |chunk| {
                sizer.feed(chunk);
                true
            },
        )
        .await;
        ensure_ok(&result, "diff")?;
        Ok(sizer.sizes)
    }

    /// Unstages the biggest files until the diff fits `cap`. Returns the size that remains
    /// (re-read, never above `cap`) and whether anything was cut. When the sizes cannot be
    /// trusted or even the smallest file is over `cap`, nothing may be sent.
    async fn apply_cap(
        &self,
        paths: Vec<String>,
        cap: usize,
    ) -> Result<(usize, bool), PrepareError> {
        let (diff, overflowed) = self.read_diff(cap.saturating_mul(CEILING_FACTOR)).await?;
        let sizes = if overflowed {
            drop(diff);
            self.streamed_section_sizes().await?
        } else if diff.len() <= cap {
            return Ok((diff.len(), false));
        } else {
            per_file_sizes(&diff)
        };
        let total: usize = sizes.iter().sum();
        // Without a one-to-one match between files and diff sections the sizes cannot be trusted.
        if sizes.len() != paths.len() {
            return Err(PrepareError::TooLarge);
        }
        let mut by_size: Vec<(usize, &String)> = sizes.into_iter().zip(&paths).collect();
        by_size.sort_by_key(|entry| std::cmp::Reverse(entry.0));
        let mut kept_bytes = total;
        let mut dropped = Vec::new();
        for (size, path) in &by_size[..by_size.len() - 1] {
            if kept_bytes <= cap {
                break;
            }
            kept_bytes -= size;
            dropped.push((*path).clone());
        }
        if kept_bytes > cap {
            return Err(PrepareError::TooLarge);
        }
        self.unstage(&dropped).await?;
        // The estimate above is only a plan; what is really left is what gets reported and checked.
        let (left, left_overflowed) = self.read_diff(cap).await?;
        if left_overflowed {
            return Err(PrepareError::TooLarge);
        }
        Ok((left.len(), true))
    }
}

struct FileStat {
    path: String,
    binary: bool,
    min_diff_bytes: usize,
}

fn ensure_ok(result: &GitRawResult, what: &str) -> Result<(), GitError> {
    if result.code == 0 {
        return Ok(());
    }
    Err(GitError::new(
        GitErrorCode::GitFailed,
        format!("git {what} failed: {}", result.stderr.trim()),
    ))
}

fn split_nul(text: &str) -> impl Iterator<Item = &str> {
    text.split('\0').filter(|entry| !entry.is_empty())
}

const SECTION_HEADER: &[u8] = b"diff --git ";

/// Counts the bytes of each `diff --git` section as a diff streams past, keeping none of it.
/// Content lines start with a space, `+`, `-` or `\`, so a header at a line start is never
/// confused with file text.
struct SectionSizer {
    sizes: Vec<usize>,
    column: usize,
    header_so_far: bool,
}

impl SectionSizer {
    fn new() -> Self {
        Self {
            sizes: Vec::new(),
            column: 0,
            header_so_far: true,
        }
    }

    fn feed(&mut self, chunk: &[u8]) {
        let lead = SECTION_HEADER.len() - 1;
        for &byte in chunk {
            if self.column < SECTION_HEADER.len() {
                self.header_so_far &= byte == SECTION_HEADER[self.column];
                self.column += 1;
                if self.column == SECTION_HEADER.len() && self.header_so_far {
                    // The header's first bytes were counted before it could be told from text.
                    if let Some(previous) = self.sizes.last_mut() {
                        *previous -= lead;
                    }
                    self.sizes.push(lead);
                }
            }
            if let Some(current) = self.sizes.last_mut() {
                *current += 1;
            }
            if byte == b'\n' {
                self.column = 0;
                self.header_so_far = true;
            }
        }
    }
}

/// Byte size of each `diff --git` section, in order.
fn per_file_sizes(diff: &str) -> Vec<usize> {
    let mut sizer = SectionSizer::new();
    sizer.feed(diff.as_bytes());
    sizer.sizes
}

#[cfg(test)]
#[path = "commit_message_index_tests.rs"]
mod tests;
