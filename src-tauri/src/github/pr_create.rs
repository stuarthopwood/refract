// Opens a pull request for a Session's branch from the Git changes panel, once the branch is
// pushed: `gh stack` when stacks are on and usable, else `gh pr create`. Every value is its own
// argv entry and `gh` runs in the Session's worktree, so no shell sees the title or body.

use std::path::Path;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::fs::git_changes_watch_state::notify_refresh;
use crate::fs::worktree_access::with_read_guard;
use crate::git::git::{GitError, GitErrorCode};
use crate::git::repo_trust::RepoTrust;
use crate::git::sync_default::current_branch;
use crate::session::agent::SessionAgent;
use crate::session::readout::{invalidate_pull_request, schedule_readout_update};

use super::gh::{gh_raw_for, map_gh_failure, non_empty_or, GhError, GhErrorCode, GhRawResult};
use super::gh_stack_state::{self, GhStackState};
use super::repo_ref::RepoRef;
use super::stack_merge::{stack_path_allowed, Route};
use super::stacks::{view_stack, ViewOutcome};

/// Creating and editing a pull request is one round trip to GitHub, with room for a slow link.
const GH_TIMEOUT: Duration = Duration::from_secs(30);
/// `gh stack submit` pushes every layer and creates their pull requests before it returns.
const SUBMIT_TIMEOUT: Duration = Duration::from_secs(120);

/// `gh stack` exit codes this flow reacts to.
const EXIT_REBASE_CONFLICT: i32 = 3;
const EXIT_ALREADY_STACKED: i32 = 5;
const EXIT_SEVERAL_STACKS: i32 = 6;
const EXIT_STACKS_UNAVAILABLE: i32 = 9;

/// What the pull request form asks for, plus the Session whose worktree lock each call takes.
pub struct PrCreateInput<'a> {
    pub session_id: &'a str,
    pub base: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub draft: bool,
    /// The stacked-pull-requests setting; the stack route also needs `gh stack` ready.
    pub stack_setting_on: bool,
    /// The Session's trust: a trusted Project's hooks run in the git `gh` spawns, an untrusted one's do not.
    pub trust: RepoTrust,
}

/// The pull request a create call opened or found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreatedPullRequest {
    pub number: u64,
    pub url: String,
}

/// A push failure keeps git's code (the panel offers a lease prompt for `push-rejected`), so it
/// is not folded into `GhError`.
#[derive(Debug)]
pub enum PrCreateError {
    Push(GitError),
    Gh(GhError),
}

impl From<GitError> for PrCreateError {
    fn from(err: GitError) -> Self {
        Self::Push(err)
    }
}

impl From<GhError> for PrCreateError {
    fn from(err: GhError) -> Self {
        Self::Gh(err)
    }
}

/// Stack route only with the setting on, `gh stack` ready and the repository not marked
/// unavailable earlier in this run.
pub fn pr_route(
    setting_on: bool,
    stack_state: &Result<GhStackState, GhError>,
    unavailable: bool,
) -> Route {
    if stack_path_allowed(setting_on, unavailable, stack_state) {
        Route::Stack
    } else {
        Route::Plain
    }
}

fn owned(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| part.to_string()).collect()
}

/// `--auto` skips the editor and creates drafts, so `--open` is what makes a ready PR.
pub fn stack_submit_argv(draft: bool) -> Vec<String> {
    let mut argv = owned(&["stack", "submit", "--auto"]);
    if !draft {
        argv.push("--open".to_string());
    }
    argv
}

/// The `gh stack init` arguments that start a stack from `base` with `branch` on it.
pub fn stack_init_argv(base: &str, branch: &str) -> Vec<String> {
    owned(&["stack", "init", "--base", base, branch])
}

/// The `gh pr create` arguments; `--draft` is added only for a draft.
pub fn pr_create_argv(
    branch: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
) -> Vec<String> {
    let mut argv = owned(&[
        "pr", "create", "--head", branch, "--base", base, "--title", title, "--body", body,
    ]);
    if draft {
        argv.push("--draft".to_string());
    }
    argv
}

/// The `gh pr edit` arguments that replace the generated title and body.
pub fn pr_edit_argv(number: u64, title: &str, body: &str) -> Vec<String> {
    owned(&[
        "pr",
        "edit",
        &number.to_string(),
        "--title",
        title,
        "--body",
        body,
    ])
}

/// `--head` matches a branch name in any fork, so the cross-repository flag is fetched to drop a
/// stranger's pull request that happens to share the branch name.
fn pr_lookup_argv(repo: &RepoRef, branch: &str) -> Vec<String> {
    owned(&[
        "pr",
        "list",
        "--repo",
        &repo.name_with_owner(),
        "--head",
        branch,
        "--state",
        "open",
        "--json",
        "number,url,isCrossRepository",
        "--limit",
        "30",
    ])
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListedPr {
    number: u64,
    url: String,
    #[serde(default)]
    is_cross_repository: bool,
}

fn parse_open_pull_request(stdout: &str) -> Option<CreatedPullRequest> {
    let listed: Vec<ListedPr> = serde_json::from_str(stdout).ok()?;
    listed
        .into_iter()
        .find(|pr| !pr.is_cross_repository)
        .map(|pr| CreatedPullRequest {
            number: pr.number,
            url: pr.url,
        })
}

/// `gh pr create` prints the new pull request's URL as its last line.
pub fn parse_created_url(stdout: &str) -> Option<CreatedPullRequest> {
    let url = stdout
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty())?
        .trim_end_matches('/');
    if !url.starts_with("https://") {
        return None;
    }
    let (_, tail) = url.rsplit_once("/pull/")?;
    let number = tail.parse().ok()?;
    Some(CreatedPullRequest {
        number,
        url: url.to_string(),
    })
}

/// What a failed `gh stack` step means: exit 9 hands over to `gh pr create`; every other failure
/// is final. A rebase conflict (3) or a branch in several stacks (6) is never worked around.
#[derive(Debug)]
pub enum StackFailure {
    /// GitHub refused stacks before anything was created.
    Unavailable,
    /// The step failed for good.
    Failed(GhError),
}

/// Classifies a failed `gh stack` step by its exit code and output.
pub fn map_stack_failure(code: i32, stderr: &str, stdout: &str) -> StackFailure {
    match code {
        EXIT_STACKS_UNAVAILABLE => StackFailure::Unavailable,
        EXIT_REBASE_CONFLICT | EXIT_SEVERAL_STACKS => StackFailure::Failed(GhError::new(
            GhErrorCode::GhFailed,
            non_empty_or(stderr, stdout, "gh stack failed."),
        )),
        _ => StackFailure::Failed(map_create_failure(stderr, stdout)),
    }
}

/// `map_gh_failure` plus the one create-specific case it has no word for.
fn map_create_failure(stderr: &str, stdout: &str) -> GhError {
    let text = format!("{stderr}\n{stdout}").to_lowercase();
    if text.contains("none of the git remotes") {
        return GhError::new(
            GhErrorCode::NoGithubRemote,
            non_empty_or(stderr, stdout, "No GitHub remote is configured."),
        );
    }
    map_gh_failure(stderr, stdout)
}

/// One `gh` call under its own worktree read guard; a guard that cannot be taken is a git error.
async fn run_gh(
    input: &PrCreateInput<'_>,
    worktree: &Path,
    argv: &[String],
    timeout: Duration,
) -> Result<GhRawResult, PrCreateError> {
    let args: Vec<&str> = argv.iter().map(String::as_str).collect();
    let result = with_read_guard(
        input.session_id,
        gh_raw_for(
            input.trust,
            worktree,
            &args,
            Some(GhErrorCode::GhNotFound),
            timeout,
        ),
    )
    .await??;
    if result.timed_out {
        return Err(GhError::new(
            GhErrorCode::Timeout,
            "GitHub did not answer in time; try again.",
        )
        .into());
    }
    Ok(result)
}

async fn find_open_pull_request(
    input: &PrCreateInput<'_>,
    worktree: &Path,
    repo: &RepoRef,
    branch: &str,
) -> Result<Option<CreatedPullRequest>, PrCreateError> {
    let argv = pr_lookup_argv(repo, branch);
    let result = run_gh(input, worktree, &argv, GH_TIMEOUT).await?;
    if result.code != 0 {
        return Err(map_create_failure(&result.stderr, &result.stdout).into());
    }
    Ok(parse_open_pull_request(&result.stdout))
}

enum StackOutcome {
    Created(CreatedPullRequest),
    Unavailable,
}

/// Init (when the branch is in no stack), submit, then the title and body, which `--auto` fills
/// with generated text. Unavailable means GitHub refused stacks before anything was created.
async fn create_on_stack(
    worktree: &Path,
    repo: &RepoRef,
    branch: &str,
    input: &PrCreateInput<'_>,
) -> Result<StackOutcome, PrCreateError> {
    let session_id = input.session_id;
    let outcome = with_read_guard(session_id, view_stack(worktree, branch)).await?;
    if matches!(outcome, ViewOutcome::NotStacked) {
        let init = run_gh(
            input,
            worktree,
            &stack_init_argv(input.base, branch),
            GH_TIMEOUT,
        )
        .await?;
        // Exit 5 is a branch that joined a stack since the view; submit carries on from there.
        if init.code != 0 && init.code != EXIT_ALREADY_STACKED {
            return stack_step_failed(&init);
        }
    }
    let submit_argv = stack_submit_argv(input.draft);
    let submit = run_gh(input, worktree, &submit_argv, SUBMIT_TIMEOUT).await?;
    if submit.code != 0 {
        return stack_step_failed(&submit);
    }
    let Some(created) = find_open_pull_request(input, worktree, repo, branch).await? else {
        return Err(GhError::new(
            GhErrorCode::GhFailed,
            "gh stack submit finished but no pull request was found for this branch.",
        )
        .into());
    };
    let edit_argv = pr_edit_argv(created.number, input.title, input.body);
    let edit = run_gh(input, worktree, &edit_argv, GH_TIMEOUT).await?;
    if edit.code != 0 {
        return Err(map_create_failure(&edit.stderr, &edit.stdout).into());
    }
    Ok(StackOutcome::Created(created))
}

fn stack_step_failed(result: &GhRawResult) -> Result<StackOutcome, PrCreateError> {
    match map_stack_failure(result.code, &result.stderr, &result.stdout) {
        StackFailure::Unavailable => Ok(StackOutcome::Unavailable),
        StackFailure::Failed(err) => Err(err.into()),
    }
}

async fn create_plain(
    worktree: &Path,
    repo: &RepoRef,
    branch: &str,
    input: &PrCreateInput<'_>,
) -> Result<CreatedPullRequest, PrCreateError> {
    let argv = pr_create_argv(branch, input.base, input.title, input.body, input.draft);
    let result = run_gh(input, worktree, &argv, GH_TIMEOUT).await?;
    if result.code != 0 {
        return Err(map_create_failure(&result.stderr, &result.stdout).into());
    }
    if let Some(created) = parse_created_url(&result.stdout) {
        return Ok(created);
    }
    find_open_pull_request(input, worktree, repo, branch)
        .await?
        .ok_or_else(|| {
            GhError::new(
                GhErrorCode::GhFailed,
                "gh pr create finished but no pull request was found for this branch.",
            )
            .into()
        })
}

/// Opens the pull request for a branch that is already pushed. A branch that already has an open
/// one gets it back, never a second. Exit 9 from `gh stack` falls back to the plain route once.
pub async fn create_pull_request(
    worktree: &Path,
    repo: &RepoRef,
    input: &PrCreateInput<'_>,
) -> Result<CreatedPullRequest, PrCreateError> {
    let branch = with_read_guard(input.session_id, current_branch(worktree))
        .await?
        .ok_or_else(|| {
            GitError::new(
                GitErrorCode::BranchMissing,
                "HEAD is detached, so there is no branch to open a pull request from.",
            )
        })?;
    if let Some(existing) = find_open_pull_request(input, worktree, repo, &branch).await? {
        return Ok(existing);
    }
    let runtime = gh_stack_state::runtime();
    let state = gh_stack_state::state(runtime).await;
    let unavailable = runtime.is_unavailable(&repo.owner, &repo.name);
    if pr_route(input.stack_setting_on, &state, unavailable) == Route::Stack {
        match create_on_stack(worktree, repo, &branch, input).await? {
            StackOutcome::Created(created) => return Ok(created),
            StackOutcome::Unavailable => runtime.mark_unavailable(&repo.owner, &repo.name),
        }
    }
    create_plain(worktree, repo, &branch, input).await
}

/// After a successful create: the readout looks the pull request up again at once (its poll
/// runs once a minute) and the panel refetches.
pub async fn finish_pull_request(
    agent: &SessionAgent,
    app_handle: &Arc<StdMutex<Option<AppHandle>>>,
    session_id: &str,
) {
    invalidate_pull_request(agent).await;
    schedule_readout_update(agent).await;
    notify_refresh(app_handle, session_id);
}

#[cfg(test)]
#[path = "pr_create_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "pr_create_stack_tests.rs"]
mod stack_tests;
