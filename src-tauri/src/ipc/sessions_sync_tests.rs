// Tests for `sessions_sync.rs`: the handler logic, driven through its pure-of-AppState helpers
// against real temp repos with a bare `origin`.

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use crate::git::git::git_raw;
use crate::git::repo_trust::RepoTrust;
use crate::git::test_support::{init_repo, install_marker_hook, run_git};

struct Rig {
    work: PathBuf,
    /// Another developer's clone, used to push commits to `origin`.
    other: PathBuf,
}

async fn rig() -> Rig {
    let work = init_repo().await;
    let origin = crate::test_scratch::path(format!("refract-sync-origin-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&origin).await.unwrap();
    run_git(&origin, &["init", "--bare", "--initial-branch=main", "-q"]).await;
    let origin_url = origin.to_string_lossy().into_owned();
    run_git(&work, &["remote", "add", "origin", &origin_url]).await;
    run_git(&work, &["push", "-q", "-u", "origin", "main"]).await;
    // Without origin/HEAD, `default_branch` would follow whichever branch a test checks out.
    run_git(&work, &["remote", "set-head", "origin", "main"]).await;
    let other = crate::test_scratch::path(format!("refract-sync-other-{}", uuid::Uuid::new_v4()));
    let parent = other.parent().unwrap().to_path_buf();
    let name = other.file_name().unwrap().to_string_lossy().into_owned();
    run_git(&parent, &["clone", "-q", &origin_url, &name]).await;
    run_git(&other, &["config", "user.email", "other@example.com"]).await;
    run_git(&other, &["config", "user.name", "Other"]).await;
    Rig { work, other }
}

impl Rig {
    fn ctx(&self) -> SyncContext {
        self.ctx_with(RepoTrust::Trusted)
    }

    fn ctx_with(&self, trust: RepoTrust) -> SyncContext {
        SyncContext {
            worktree: self.work.clone(),
            repository_id: format!("sync-test-{}", uuid::Uuid::new_v4()),
            base_branch: "fallback-base".to_string(),
            trust,
        }
    }

    async fn publish(&self, file: &str) {
        tokio::fs::write(self.other.join(file), file).await.unwrap();
        run_git(&self.other, &["add", file]).await;
        run_git(&self.other, &["commit", "-q", "-m", file]).await;
        run_git(&self.other, &["push", "-q", "origin", "main"]).await;
    }

    async fn head(&self) -> String {
        git_raw(&self.work, &["rev-parse", "HEAD"], None)
            .await
            .stdout
    }

    async fn make_dirty(&self) {
        tokio::fs::write(self.work.join("README.md"), "edited\n")
            .await
            .unwrap();
    }
}

fn session_id() -> String {
    format!("sync-session-{}", uuid::Uuid::new_v4())
}

async fn running() -> bool {
    true
}

async fn idle() -> bool {
    false
}

#[tokio::test]
async fn a_running_turn_outranks_a_dirty_worktree() {
    let rig = rig().await;
    rig.make_dirty().await;

    assert_eq!(
        blocked_reason(&rig.work, &running).await,
        Some("turn-running")
    );
    assert_eq!(blocked_reason(&rig.work, &idle).await, Some("dirty"));
}

#[tokio::test]
async fn an_idle_clean_worktree_is_not_blocked() {
    let rig = rig().await;

    assert_eq!(blocked_reason(&rig.work, &idle).await, None);
}

#[test]
fn only_working_and_needs_you_count_as_a_running_turn() {
    assert!(is_turn_running(SessionStatus::Working));
    assert!(is_turn_running(SessionStatus::NeedsYou));
    assert!(!is_turn_running(SessionStatus::Idle));
    assert!(!is_turn_running(SessionStatus::Stopped));
}

#[tokio::test]
async fn a_pull_blocked_up_front_never_fetches_or_merges() {
    let rig = rig().await;
    rig.publish("remote.txt").await;
    let before = rig.head().await;

    let pull = run_pull(&rig.ctx(), &session_id(), "main", &running)
        .await
        .unwrap();

    assert_eq!(pull, Pull::Blocked("turn-running"));
    assert_eq!(rig.head().await, before);
}

#[tokio::test]
async fn a_turn_started_during_the_fetch_blocks_the_merge() {
    let rig = rig().await;
    rig.publish("remote.txt").await;
    let before = rig.head().await;
    let calls = AtomicUsize::new(0);
    // Idle for the first check, running by the re-check under the write guard.
    let probe = || {
        let call = calls.fetch_add(1, Ordering::SeqCst);
        async move { call >= 1 }
    };

    let pull = run_pull(&rig.ctx(), &session_id(), "main", &probe)
        .await
        .unwrap();

    assert_eq!(pull, Pull::Blocked("turn-running"));
    assert_eq!(
        calls.load(Ordering::SeqCst),
        2,
        "checked again under the guard"
    );
    assert_eq!(rig.head().await, before, "nothing was merged");
}

#[tokio::test]
async fn a_failed_fetch_is_an_error_naming_the_remote_branch() {
    let rig = rig().await;
    run_git(
        &rig.work,
        &["remote", "set-url", "origin", "does-not-exist-anywhere"],
    )
    .await;

    let err = run_pull(&rig.ctx(), &session_id(), "main", &idle)
        .await
        .unwrap_err();

    assert_eq!(err.message, "Could not fetch origin/main");
    assert_eq!(err.code, GitErrorCode::GitFailed.as_str());
}

#[tokio::test]
async fn pulling_on_the_checked_out_default_branch_fast_forwards() {
    let rig = rig().await;
    rig.publish("remote.txt").await;

    let pull = run_pull(&rig.ctx(), &session_id(), "main", &idle)
        .await
        .unwrap();

    assert_eq!(
        pull,
        Pull::Done(MergeOutcome::Merged {
            mode: MergeMode::FastForward,
            commits: 1
        })
    );
}

#[tokio::test]
async fn a_trusted_pull_runs_the_repository_hooks() {
    let rig = rig().await;
    rig.publish("remote.txt").await;
    let marker = install_marker_hook(&rig.work, "post-merge").await;

    run_pull(
        &rig.ctx_with(RepoTrust::Trusted),
        &session_id(),
        "main",
        &idle,
    )
    .await
    .unwrap();

    assert!(marker.exists(), "the post-merge hook ran");
}

#[tokio::test]
async fn an_untrusted_pull_still_merges_but_skips_the_repository_hooks() {
    let rig = rig().await;
    rig.publish("remote.txt").await;
    let marker = install_marker_hook(&rig.work, "post-merge").await;

    let pull = run_pull(
        &rig.ctx_with(RepoTrust::Untrusted),
        &session_id(),
        "main",
        &idle,
    )
    .await
    .unwrap();

    assert!(matches!(pull, Pull::Done(MergeOutcome::Merged { .. })));
    assert!(rig.work.join("remote.txt").exists());
    assert!(!marker.exists(), "the post-merge hook did not run");
}

#[tokio::test]
async fn the_live_branch_decides_between_fast_forward_and_merge() {
    let rig = rig().await;
    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;
    tokio::fs::write(rig.work.join("mine.txt"), "mine\n")
        .await
        .unwrap();
    run_git(&rig.work, &["add", "mine.txt"]).await;
    run_git(&rig.work, &["commit", "-q", "-m", "mine"]).await;
    rig.publish("remote.txt").await;

    let pull = run_pull(&rig.ctx(), &session_id(), "main", &idle)
        .await
        .unwrap();

    assert_eq!(
        pull,
        Pull::Done(MergeOutcome::Merged {
            mode: MergeMode::Merge,
            commits: 1
        })
    );
}

#[tokio::test]
async fn status_reports_the_count_and_the_live_branch() {
    let rig = rig().await;
    rig.publish("remote.txt").await;

    let on_main = sync_status(&rig.ctx(), &idle).await;
    assert_eq!(on_main["behind"], 1);
    assert_eq!(on_main["defaultBranch"], "main");
    assert_eq!(on_main["onDefault"], true);
    assert_eq!(on_main["blockedReason"], Value::Null);

    run_git(&rig.work, &["switch", "-q", "-c", "feature"]).await;
    let on_feature = sync_status(&rig.ctx(), &running).await;
    assert_eq!(on_feature["onDefault"], false);
    assert_eq!(on_feature["blockedReason"], "turn-running");
}

#[tokio::test]
async fn status_has_no_count_when_the_fetch_fails() {
    let rig = rig().await;
    run_git(
        &rig.work,
        &["remote", "set-url", "origin", "does-not-exist-anywhere"],
    )
    .await;

    let status = sync_status(&rig.ctx(), &idle).await;

    assert_eq!(status["behind"], Value::Null);
    assert_eq!(status["defaultBranch"], "main");
}

#[tokio::test]
async fn status_has_no_count_and_falls_back_to_the_base_branch_when_no_default_resolves() {
    let work = init_repo().await;
    // No remote, no `main`/`master`, and a detached HEAD leave nothing for `default_branch`.
    run_git(&work, &["branch", "-m", "dev"]).await;
    run_git(&work, &["switch", "-q", "--detach"]).await;
    let ctx = SyncContext {
        worktree: work,
        repository_id: format!("sync-test-{}", uuid::Uuid::new_v4()),
        base_branch: "fallback-base".to_string(),
        trust: RepoTrust::Trusted,
    };

    let status = sync_status(&ctx, &idle).await;

    assert_eq!(status["behind"], Value::Null);
    assert_eq!(status["defaultBranch"], "fallback-base");
    assert_eq!(status["onDefault"], false);
}

#[test]
fn every_pull_result_has_its_wire_shape() {
    let blocked = pull_json("main", &Pull::Blocked("dirty"));
    assert_eq!(blocked["status"], "blocked");
    assert_eq!(blocked["reason"], "dirty");

    let up_to_date = pull_json("main", &Pull::Done(MergeOutcome::UpToDate));
    assert_eq!(up_to_date["status"], "up-to-date");

    let merged = pull_json(
        "main",
        &Pull::Done(MergeOutcome::Merged {
            mode: MergeMode::FastForward,
            commits: 3,
        }),
    );
    assert_eq!(merged["mode"], "fast-forward");
    assert_eq!(merged["commits"], 3);

    let conflict = pull_json(
        "main",
        &Pull::Done(MergeOutcome::Conflict(vec!["a.txt".to_string()])),
    );
    assert_eq!(conflict["status"], "conflict");
    assert_eq!(conflict["files"][0], "a.txt");
    assert_eq!(conflict["defaultBranch"], "main");
}
