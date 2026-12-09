// Tests for the budgets and the timed-out / unavailable outcomes of `read_changes_status`.
// A zero budget fires at the first poll, before git can finish, so no test sleeps or races.

use super::*;
use crate::git::test_support::init_repo;

async fn outcome(repo: &Path, budgets: ChangesStatusBudgets) -> Result<(), ChangesStatusError> {
    read_changes_status_with_budgets(repo, "main", budgets)
        .await
        .map(|_| ())
}

#[tokio::test]
async fn a_status_deadline_reports_timed_out() {
    let repo = init_repo().await;
    let budgets = ChangesStatusBudgets {
        status: Duration::ZERO,
        ..BUDGETS
    };

    assert_eq!(
        outcome(&repo, budgets).await,
        Err(ChangesStatusError::TimedOut)
    );
}

#[tokio::test]
async fn the_overall_deadline_reports_timed_out() {
    let repo = init_repo().await;
    let budgets = ChangesStatusBudgets {
        overall: Duration::ZERO,
        ..BUDGETS
    };

    assert_eq!(
        outcome(&repo, budgets).await,
        Err(ChangesStatusError::TimedOut)
    );
}

#[tokio::test]
async fn a_numstat_deadline_is_not_a_timeout_and_leaves_counts_at_zero() {
    let repo = init_repo().await;
    tokio::fs::write(repo.join("README.md"), "edited\n")
        .await
        .unwrap();
    let budgets = ChangesStatusBudgets {
        diff: Duration::ZERO,
        ..BUDGETS
    };

    let snapshot = read_changes_status_with_budgets(&repo, "main", budgets)
        .await
        .expect("a numstat deadline still gives a snapshot");

    assert_eq!(snapshot.groups.changes.len(), 1);
    assert_eq!(
        (
            snapshot.groups.changes[0].additions,
            snapshot.groups.changes[0].deletions
        ),
        (0, 0)
    );
}

#[tokio::test]
async fn a_directory_that_is_not_a_repository_is_unavailable_not_timed_out() {
    let dir = crate::test_scratch::path(format!("refract-not-a-repo-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();

    assert_eq!(
        outcome(&dir, BUDGETS).await,
        Err(ChangesStatusError::Unavailable)
    );
}

#[tokio::test]
async fn a_missing_worktree_is_unavailable_not_timed_out() {
    let missing =
        crate::test_scratch::path(format!("refract-no-worktree-{}", uuid::Uuid::new_v4()));

    assert_eq!(
        outcome(&missing, BUDGETS).await,
        Err(ChangesStatusError::Unavailable)
    );
}

#[tokio::test]
async fn a_clean_repository_gives_an_empty_snapshot() {
    let repo = init_repo().await;

    let snapshot = read_changes_status(&repo, "main")
        .await
        .expect("a clean repo is readable");

    assert_eq!(snapshot.header.branch, "main");
    assert!(snapshot.groups.conflicts.is_empty() && snapshot.groups.staged.is_empty());
    assert!(snapshot.groups.changes.is_empty() && snapshot.groups.untracked.is_empty());
}

#[tokio::test]
async fn a_repository_whose_git_status_fails_is_unavailable_not_timed_out() {
    let repo = init_repo().await;
    tokio::fs::write(repo.join(".git").join("index"), b"not an index")
        .await
        .unwrap();

    assert_eq!(
        outcome(&repo, BUDGETS).await,
        Err(ChangesStatusError::Unavailable)
    );
}

#[test]
fn test_builds_get_a_larger_budget_than_production() {
    assert!(BUDGETS.status > PRODUCTION_BUDGETS.status);
    assert!(BUDGETS.diff > PRODUCTION_BUDGETS.diff);
    assert!(BUDGETS.overall > PRODUCTION_BUDGETS.overall);
}
