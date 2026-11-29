// IPC handler for `pullRequests.updateBranch` (the merge card's Update branch, FR-261). Split from
// `handlers.rs` for the 600-line cap.

use std::path::Path;

use serde_json::Value;

use crate::github::gh_mutations;
use crate::ipc::{invalid_argument, AppState, HandlerFuture, IpcError};

use super::{
    check_not_stale, forget_cache, map_gh_error, notify_changed, repo_path_for, stale_error,
    valid_pull_request_number, STALE_ERROR_DIALOG,
};

const USAGE: &str =
    "pullRequests.updateBranch expects (repositoryId, number, { method, expectedHeadSha })";

struct UpdateBranchArgs<'a> {
    repository_id: &'a str,
    number: u64,
    rebase: bool,
    expected_head_sha: &'a str,
}

fn parse_args(args: &[Value]) -> Result<UpdateBranchArgs<'_>, IpcError> {
    let repository_id = args
        .first()
        .and_then(Value::as_str)
        .ok_or_else(|| invalid_argument(USAGE))?;
    let number = valid_pull_request_number(args, 1).ok_or_else(|| invalid_argument(USAGE))?;
    let input = args
        .get(2)
        .and_then(Value::as_object)
        .ok_or_else(|| invalid_argument(USAGE))?;
    // Squash is a merge method only; updating a branch is a merge or a rebase.
    let rebase = match input.get("method").and_then(Value::as_str) {
        Some("merge") => false,
        Some("rebase") => true,
        _ => {
            return Err(invalid_argument(
                "pullRequests.updateBranch expects method to be 'merge' | 'rebase'",
            ))
        }
    };
    let expected_head_sha = input
        .get("expectedHeadSha")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            invalid_argument(
                "pullRequests.updateBranch expects expectedHeadSha to be a non-empty string",
            )
        })?;
    Ok(UpdateBranchArgs {
        repository_id,
        number,
        rebase,
        expected_head_sha,
    })
}

/// A closed or merged pull request has no branch to bring up to date.
fn check_open(fresh_state: &str) -> Result<(), IpcError> {
    if fresh_state.eq_ignore_ascii_case("OPEN") {
        Ok(())
    } else {
        Err(invalid_argument(
            "A closed or merged pull request cannot be updated.",
        ))
    }
}

/// The head check is the mutation's own `expectedHeadOid`, so a head that moves after the
/// staleness read is still refused by GitHub as `stale` (atomic, FR-021).
async fn update_branch_in(
    repository_id: &str,
    repo_path: &Path,
    number: u64,
    rebase: bool,
    expected_head_sha: &str,
) -> Result<(), IpcError> {
    let (stale, fresh) = check_not_stale(repository_id, repo_path, number, true)
        .await
        .map_err(map_gh_error)?;
    check_open(&fresh.state)?;
    if stale {
        return Err(stale_error(STALE_ERROR_DIALOG));
    }
    gh_mutations::update_branch(repo_path, &fresh.id, expected_head_sha, rebase)
        .await
        .map_err(map_gh_error)?;
    // The head moved, so the cached staleness entry no longer describes this pull request.
    forget_cache(repository_id, number);
    Ok(())
}

pub(super) fn pull_requests_update_branch(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let parsed = parse_args(&args)?;
        let (repo_path, _) = repo_path_for(&state, parsed.repository_id).await?;
        update_branch_in(
            parsed.repository_id,
            &repo_path,
            parsed.number,
            parsed.rebase,
            parsed.expected_head_sha,
        )
        .await?;
        notify_changed(&state, parsed.repository_id, parsed.number);
        Ok(Value::Null)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc::pull_requests::remember_fresh;
    use serde_json::json;

    fn args(input: Value) -> Vec<Value> {
        vec![json!("repo-1"), json!(42), input]
    }

    #[test]
    fn parse_args_maps_merge_and_rebase() {
        let merge_args = args(json!({ "method": "merge", "expectedHeadSha": "abc" }));
        let merge = parse_args(&merge_args).expect("merge parses");
        assert!(!merge.rebase);
        assert_eq!(merge.number, 42);
        assert_eq!(merge.repository_id, "repo-1");
        assert_eq!(merge.expected_head_sha, "abc");

        let rebase_args = args(json!({ "method": "rebase", "expectedHeadSha": "abc" }));
        assert!(parse_args(&rebase_args).expect("rebase parses").rebase);
    }

    #[test]
    fn parse_args_rejects_a_bad_method() {
        for method in [json!("squash"), json!("bogus"), json!(7), Value::Null] {
            let bad = args(json!({ "method": method, "expectedHeadSha": "abc" }));
            let err = parse_args(&bad).err().expect("bad method refused");
            assert_eq!(err.code, "invalid-argument");
            assert!(err.message.contains("method"));
        }
        let missing = args(json!({ "expectedHeadSha": "abc" }));
        assert!(parse_args(&missing).is_err());
    }

    #[test]
    fn parse_args_rejects_an_empty_or_missing_expected_head_sha() {
        for input in [
            json!({ "method": "merge", "expectedHeadSha": "" }),
            json!({ "method": "merge", "expectedHeadSha": 5 }),
            json!({ "method": "merge" }),
        ] {
            let err = parse_args(&args(input))
                .err()
                .expect("expectedHeadSha refused");
            assert_eq!(err.code, "invalid-argument");
            assert!(err.message.contains("expectedHeadSha"));
        }
    }

    #[test]
    fn parse_args_rejects_a_bad_repository_number_or_input_shape() {
        assert!(parse_args(&[]).is_err());
        assert!(parse_args(&[json!("repo-1"), json!(0), json!({})]).is_err());
        assert!(parse_args(&[json!("repo-1"), json!(42), json!("merge")]).is_err());
    }

    #[test]
    fn should_refuse_a_closed_or_merged_pull_request_as_invalid_argument() {
        assert!(check_open("OPEN").is_ok());
        for state in ["CLOSED", "MERGED"] {
            let err = check_open(state).expect_err("non-open refused");
            assert_eq!(err.code, "invalid-argument", "{state}");
        }
    }

    type Calls = std::rc::Rc<std::cell::RefCell<Vec<Vec<String>>>>;

    fn view_json(state: &str, updated_at: &str, head: &str) -> String {
        json!({
            "id": "PR_node1", "updatedAt": updated_at, "headRefOid": head,
            "mergeable": "MERGEABLE", "mergeStateStatus": "BEHIND",
            "isDraft": false, "state": state
        })
        .to_string()
    }

    fn is_mutation(args: &[String]) -> bool {
        args.get(1).map(String::as_str) == Some("graphql")
    }

    /// A scratch repo whose `origin` makes `owner_repo_for` resolve with no network; every `gh`
    /// call goes to the fake, which records its argv. `mutation_failure` is the stderr the
    /// GraphQL mutation fails with, or `None` for success.
    async fn repo_with_fake_gh(
        view: String,
        mutation_failure: Option<&str>,
    ) -> (
        std::path::PathBuf,
        crate::github::gh_fake::FakeGhGuard,
        Calls,
    ) {
        let repo = crate::git::test_support::init_repo().await;
        crate::git::test_support::run_git(
            &repo,
            &[
                "remote",
                "add",
                "origin",
                "https://github.com/octocat/refract.git",
            ],
        )
        .await;
        let calls: Calls = Default::default();
        let log = calls.clone();
        let failure = mutation_failure.map(str::to_string);
        let guard = crate::github::gh_fake::install(move |args| {
            log.borrow_mut().push(args.to_vec());
            if is_mutation(args) {
                match &failure {
                    None => crate::github::gh_fake::success("{}"),
                    Some(stderr) => crate::github::gh_fake::failure(stderr.clone()),
                }
            } else if args.first().map(String::as_str) == Some("pr")
                && args.get(1).map(String::as_str) == Some("view")
            {
                crate::github::gh_fake::success(view.clone())
            } else {
                crate::github::gh_fake::failure(format!("unscripted gh call: {args:?}"))
            }
        });
        (repo, guard, calls)
    }

    fn mutation_calls(calls: &Calls) -> usize {
        calls.borrow().iter().filter(|a| is_mutation(a)).count()
    }

    #[tokio::test]
    async fn should_refuse_as_stale_without_calling_the_mutation_when_the_pull_request_moved() {
        let (repo, _guard, calls) =
            repo_with_fake_gh(view_json("OPEN", "2026-11-29T10:00:00Z", "newhead"), None).await;
        remember_fresh(
            "repo-stale",
            42,
            "2026-11-29T09:00:00Z".into(),
            "oldhead".into(),
        );

        let err = update_branch_in("repo-stale", &repo, 42, false, "oldhead")
            .await
            .expect_err("a moved pull request is refused");

        assert_eq!(err.code, "stale");
        assert_eq!(err.message, STALE_ERROR_DIALOG);
        assert_eq!(mutation_calls(&calls), 0);
    }

    #[tokio::test]
    async fn should_refuse_a_merged_pull_request_as_invalid_argument_without_the_mutation() {
        let (repo, _guard, calls) =
            repo_with_fake_gh(view_json("MERGED", "2026-11-29T10:00:00Z", "abc"), None).await;
        remember_fresh(
            "repo-merged",
            42,
            "2026-11-29T10:00:00Z".into(),
            "abc".into(),
        );

        let err = update_branch_in("repo-merged", &repo, 42, false, "abc")
            .await
            .expect_err("a merged pull request is refused");

        assert_eq!(err.code, "invalid-argument");
        assert_eq!(mutation_calls(&calls), 0);
    }

    #[tokio::test]
    async fn should_pin_the_mutation_to_the_expected_head_and_forget_the_cache_on_success() {
        let (repo, _guard, calls) =
            repo_with_fake_gh(view_json("OPEN", "2026-11-29T10:00:00Z", "abc"), None).await;
        remember_fresh("repo-ok", 42, "2026-11-29T10:00:00Z".into(), "abc".into());

        update_branch_in("repo-ok", &repo, 42, true, "abc")
            .await
            .expect("update succeeds");

        assert_eq!(mutation_calls(&calls), 1);
        let mutation = calls
            .borrow()
            .iter()
            .find(|args| is_mutation(args))
            .cloned()
            .expect("mutation call");
        assert!(mutation.contains(&"pullRequestId=PR_node1".to_string()));
        assert!(mutation.contains(&"expectedHeadOid=abc".to_string()));
        assert!(mutation.contains(&"updateMethod=REBASE".to_string()));
        // The cache entry is gone, so a require-cache check now counts as stale.
        let (stale, _) = check_not_stale("repo-ok", &repo, 42, true)
            .await
            .expect("staleness check");
        assert!(stale);
    }

    #[tokio::test]
    async fn should_map_a_head_mismatch_from_the_mutation_to_stale() {
        let (repo, _guard, _calls) = repo_with_fake_gh(
            view_json("OPEN", "2026-11-29T10:00:00Z", "abc"),
            Some("gh: Head branch was modified. Review and try the update again."),
        )
        .await;
        remember_fresh("repo-race", 42, "2026-11-29T10:00:00Z".into(), "abc".into());

        let err = update_branch_in("repo-race", &repo, 42, false, "abc")
            .await
            .expect_err("a raced head is refused");

        assert_eq!(err.code, "stale");
    }
}
