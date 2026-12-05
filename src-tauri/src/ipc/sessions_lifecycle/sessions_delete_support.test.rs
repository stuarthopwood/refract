// Session log removal against temp dirs only; never a real `~/.omp`.

use std::path::PathBuf;

use super::*;
use crate::store::registry::Session;

fn session_in(id: &str, dir: Option<&Path>) -> Session {
    Session {
        id: id.to_string(),
        kind: crate::store::session_kind::SessionKind::Project,
        repository_id: Some("repo".to_string()),
        name: "test".to_string(),
        branch: None,
        base_branch: None,
        worktree_path: None,
        session_dir: dir.map(|d| d.to_string_lossy().into_owned()),
        current_conversation: None,
        last_message_count: None,
        last_model: None,
        last_thinking_level: None,
        created_at: "2026-01-01T00:00:00.000Z".to_string(),
        last_activity_at: "2026-01-01T00:00:00.000Z".to_string(),
        archived_at: None,
        archived_by: None,
        hidden_at: None,
        delete_pending: None,
        branch_untrusted: false,
        manager: false,
        persona: None,
        paused_held: None,
        current_turn_subagents: None,
        stopped_on_request_conversation: None,
        stopped_on_request_at_size: None,
        pinned_model: false,
        origin_issue: None,
        parent_session_id: None,
    }
}

/// A sessions root holding one folder with a Conversation, its artifact folder and a file that is
/// not a Conversation; returns `(root, folder)`.
fn folder_with_logs() -> (PathBuf, PathBuf) {
    let scratch = crate::test_scratch::path(format!("del-logs-{}", uuid::Uuid::new_v4()));
    let root = scratch.join("sessions-root");
    let folder = root.join("--c--work--repo--");
    std::fs::create_dir_all(folder.join("2026-01-01T00-00-00-000Z_a")).unwrap();
    std::fs::write(folder.join("2026-01-01T00-00-00-000Z_a.jsonl"), "{}\n").unwrap();
    std::fs::write(folder.join("2026-01-01T00-00-00-000Z_a/out.txt"), "x").unwrap();
    std::fs::write(folder.join("notes.txt"), "kept by OMP").unwrap();
    (root, folder)
}

#[tokio::test]
async fn a_sole_owner_removes_the_whole_session_folder() {
    let (root, folder) = folder_with_logs();

    delete_session_logs(&folder.to_string_lossy(), false, &root).await;

    assert!(!folder.exists());
    assert!(root.exists());
}

#[tokio::test]
async fn a_shared_folder_is_left_untouched() {
    let (root, folder) = folder_with_logs();

    delete_session_logs(&folder.to_string_lossy(), true, &root).await;

    assert!(folder.join("notes.txt").exists());
    assert!(folder.join("2026-01-01T00-00-00-000Z_a.jsonl").exists());
    assert!(folder.join("2026-01-01T00-00-00-000Z_a/out.txt").exists());
}

#[tokio::test]
async fn deleting_one_of_two_sessions_on_a_folder_keeps_the_siblings_files() {
    let (root, folder) = folder_with_logs();
    let leaving = session_in("leaving", Some(&folder));
    let staying = session_in("staying", Some(&folder));
    let shared = shares_session_dir(&[leaving.clone(), staying], &leaving);

    delete_session_logs(&folder.to_string_lossy(), shared, &root).await;

    assert!(shared);
    assert!(folder.join("2026-01-01T00-00-00-000Z_a.jsonl").exists());
    assert!(folder.join("2026-01-01T00-00-00-000Z_a/out.txt").exists());
    assert!(folder.join("notes.txt").exists());
}

#[tokio::test]
async fn a_sole_owner_whose_folder_is_the_sessions_root_removes_nothing_and_reports_it() {
    let (root, folder) = folder_with_logs();

    let left = delete_session_logs(&root.to_string_lossy(), false, &root).await;

    assert_eq!(left, vec![root.to_string_lossy().into_owned()]);
    assert!(folder.join("2026-01-01T00-00-00-000Z_a.jsonl").exists());
    assert!(folder.join("notes.txt").exists());
}

#[tokio::test]
async fn a_removed_folder_and_a_shared_folder_report_nothing_left() {
    let (root, folder) = folder_with_logs();

    assert!(delete_session_logs(&folder.to_string_lossy(), true, &root)
        .await
        .is_empty());
    assert!(delete_session_logs(&folder.to_string_lossy(), false, &root)
        .await
        .is_empty());
}

#[tokio::test]
async fn a_sole_owner_whose_folder_is_outside_the_sessions_root_removes_nothing() {
    let (root, _folder) = folder_with_logs();
    let outside = root.parent().unwrap().join("outside-folder");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("sentinel.txt"), "keep").unwrap();

    delete_session_logs(&outside.to_string_lossy(), false, &root).await;

    assert!(outside.join("sentinel.txt").exists());
}

/// Creates a directory junction (no privilege needed on Windows). Skips outside CI when the OS
/// refuses; fails in CI so the refusal is never silently unproven there.
#[cfg(windows)]
fn junction_or_skip(link: &Path, target: &Path) -> bool {
    let made = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .output()
        .is_ok_and(|out| out.status.success());
    if !made {
        assert!(
            std::env::var("CI").is_err(),
            "junction creation failed in CI: {link:?} -> {target:?}"
        );
        eprintln!("skipping: mklink refused (sandbox restriction, not CI)");
    }
    made
}

#[cfg(windows)]
#[tokio::test]
async fn a_sole_owner_whose_folder_is_a_junction_leaves_the_target_alone() {
    let (root, _folder) = folder_with_logs();
    let outside = root.parent().unwrap().join("junction-target");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("sentinel.txt"), "keep").unwrap();
    let link = root.join("--linked--");
    if !junction_or_skip(&link, &outside) {
        return;
    }

    delete_session_logs(&link.to_string_lossy(), false, &root).await;

    assert!(outside.join("sentinel.txt").exists());
}

#[tokio::test]
async fn a_missing_folder_is_not_an_error() {
    let (root, folder) = folder_with_logs();

    delete_session_logs(&root.join("absent").to_string_lossy(), false, &root).await;

    assert!(folder.exists());
}

#[test]
fn another_session_on_the_same_folder_counts_as_sharing() {
    let dir = Path::new("C:/home/.omp/agent/sessions/--c--home--");
    let me = session_in("me", Some(dir));
    let other = session_in("other", Some(dir));

    assert!(shares_session_dir(&[me.clone(), other], &me));
}

#[test]
fn a_session_alone_on_its_folder_does_not_share() {
    let me = session_in(
        "me",
        Some(Path::new("C:/home/.omp/agent/sessions/--c--a--")),
    );
    let other = session_in(
        "other",
        Some(Path::new("C:/home/.omp/agent/sessions/--c--b--")),
    );
    let no_dir = session_in("nodir", None);

    assert!(!shares_session_dir(&[me.clone(), other, no_dir], &me));
}

// Archive and delete both end in `on_worktree_released` (the lifecycle tests count those calls), so
// one test on the hook covers the cache drop for each.
#[tokio::test]
async fn the_release_hook_drops_only_that_sessions_cached_merged_pr_answer() {
    use std::cell::Cell;
    use std::rc::Rc;

    use crate::git::test_support::{init_repo, run_git};
    use crate::github::{gh_fake, pr_merged::merged_pr_for_branch};

    let repo = init_repo().await;
    run_git(
        &repo,
        &[
            "remote",
            "add",
            "origin",
            "https://github.com/acme/widgets.git",
        ],
    )
    .await;
    let calls = Rc::new(Cell::new(0));
    let seen = calls.clone();
    let _fake = gh_fake::install(move |_| {
        seen.set(seen.get() + 1);
        gh_fake::success(r#"{"data":{"repository":{"pullRequests":{"nodes":[]}}}}"#.to_string())
    });
    let created = "2026-01-10T00:00:00.000Z";
    let released = uuid::Uuid::new_v4().to_string();
    let kept = uuid::Uuid::new_v4().to_string();
    merged_pr_for_branch(&released, &repo, "feat/x", created).await;
    merged_pr_for_branch(&kept, &repo, "feat/x", created).await;
    assert_eq!(calls.get(), 2);

    on_worktree_released(&released);

    merged_pr_for_branch(&kept, &repo, "feat/x", created).await;
    assert_eq!(calls.get(), 2, "another Session's answer stays cached");
    merged_pr_for_branch(&released, &repo, "feat/x", created).await;
    assert_eq!(calls.get(), 3, "the released Session is asked again");
}
