// IPC handler for `pullRequests.updateBranch` (the merge card's Update branch, FR-261). Split from
// `handlers.rs` for the 600-line cap.

use serde_json::Value;

use crate::github::gh_mutations;
use crate::ipc::{invalid_argument, AppState, HandlerFuture, IpcError};

use super::{
    check_not_stale, forget_cache, map_gh_error, notify_changed, repo_path_for, stale_error,
    valid_pull_request_number, STALE_ERROR_DIALOG, STALE_ERROR_DIALOG_MOVED,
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

/// `gh pr update-branch` has no head pin, so the head the card showed is compared here first.
fn check_head_unmoved(fresh_head_sha: &str, expected_head_sha: &str) -> Result<(), IpcError> {
    if fresh_head_sha == expected_head_sha {
        Ok(())
    } else {
        Err(stale_error(STALE_ERROR_DIALOG_MOVED))
    }
}

pub(super) fn pull_requests_update_branch(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let parsed = parse_args(&args)?;
        let (repo_path, _) = repo_path_for(&state, parsed.repository_id).await?;
        let (stale, fresh) = check_not_stale(parsed.repository_id, &repo_path, parsed.number, true)
            .await
            .map_err(map_gh_error)?;
        if stale {
            return Err(stale_error(STALE_ERROR_DIALOG));
        }
        check_head_unmoved(&fresh.head_sha, parsed.expected_head_sha)?;
        gh_mutations::update_branch(&repo_path, parsed.number, parsed.rebase)
            .await
            .map_err(map_gh_error)?;
        // The head moved, so the cached staleness entry no longer describes this pull request.
        forget_cache(parsed.repository_id, parsed.number);
        notify_changed(&state, parsed.repository_id, parsed.number);
        Ok(Value::Null)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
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
    fn a_moved_head_is_refused_as_stale_and_the_same_head_passes() {
        assert!(check_head_unmoved("abc", "abc").is_ok());
        let err = check_head_unmoved("def", "abc")
            .err()
            .expect("moved head refused");
        assert_eq!(err.code, "stale");
        assert_eq!(err.message, STALE_ERROR_DIALOG_MOVED);
    }
}
