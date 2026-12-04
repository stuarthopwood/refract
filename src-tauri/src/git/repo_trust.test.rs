// A repository's own hooks must run for a trusted Project and never for an untrusted one.

use super::*;
use crate::git::test_support::{init_repo, install_marker_hook};

async fn commit_with(trust: RepoTrust, repo: &Path) -> GitRawResult {
    git_raw_for(
        trust,
        repo,
        &["commit", "-q", "--allow-empty", "-m", "probe"],
        &[],
        None,
    )
    .await
}

#[test]
fn the_flag_maps_to_the_trust_decision() {
    assert_eq!(RepoTrust::of(true), RepoTrust::Trusted);
    assert_eq!(RepoTrust::of(false), RepoTrust::Untrusted);
    assert!(RepoTrust::Trusted.is_trusted());
    assert!(!RepoTrust::Untrusted.is_trusted());
}

#[tokio::test]
async fn a_trusted_run_applies_the_repository_hooks() {
    let repo = init_repo().await;
    let marker = install_marker_hook(&repo, "pre-commit").await;

    let result = commit_with(RepoTrust::Trusted, &repo).await;

    assert_eq!(result.code, 0, "{}", result.stderr);
    assert!(marker.exists(), "the pre-commit hook ran");
}

#[tokio::test]
async fn an_untrusted_run_skips_the_repository_hooks_but_still_commits() {
    let repo = init_repo().await;
    let marker = install_marker_hook(&repo, "pre-commit").await;

    let result = commit_with(RepoTrust::Untrusted, &repo).await;

    assert_eq!(result.code, 0, "{}", result.stderr);
    assert!(!marker.exists(), "the pre-commit hook did not run");
}
