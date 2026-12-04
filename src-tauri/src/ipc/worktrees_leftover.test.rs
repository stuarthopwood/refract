use super::*;
use crate::git::test_support::{git_stdout, init_repo_with_origin, run_git};
use crate::git::worktrees::add_worktree_with_generated_name;

fn no_owner() -> Owned {
    Owned::default()
}

async fn pushed_repo() -> PathBuf {
    let (repo, _origin) = init_repo_with_origin().await;
    run_git(&repo, &["push", "-q", "origin", "main"]).await;
    repo
}

fn code_of(result: Result<(), IpcError>) -> &'static str {
    result.expect_err("expected a refusal").code
}

/// The common case: ownership does not change while the removal runs.
async fn remove_leftover(
    repo: &Path,
    owned: &Owned,
    kind: LeftoverKind,
    name: &str,
    confirmed: bool,
) -> Result<(), IpcError> {
    confirm_gate(repo, owned, kind, name, confirmed).await?;
    remove_checked(repo, owned, kind, name).await
}

#[tokio::test]
async fn a_folder_a_session_owns_is_refused_and_survives() {
    let repo = pushed_repo().await;
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let owned = Owned {
        paths: vec![added.worktree_path.to_string_lossy().into_owned()],
        branches: vec![added.branch.clone()],
    };
    let name = added
        .worktree_path
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();

    let refused = remove_leftover(&repo, &owned, LeftoverKind::Folder, &name, true).await;

    assert_eq!(code_of(refused), "not-leftover");
    assert!(added.worktree_path.exists());
}

#[tokio::test]
async fn unconfirmed_dirty_work_is_refused_and_confirmed_work_is_removed() {
    let repo = pushed_repo().await;
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    tokio::fs::write(added.worktree_path.join("wip.txt"), b"unsaved")
        .await
        .unwrap();
    let name = added
        .worktree_path
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();

    let refused = remove_leftover(&repo, &no_owner(), LeftoverKind::Folder, &name, false).await;
    assert_eq!(code_of(refused), CONFIRM_REQUIRED);
    assert!(added.worktree_path.join("wip.txt").exists());

    remove_leftover(&repo, &no_owner(), LeftoverKind::Folder, &name, true)
        .await
        .expect("confirmed removal");
    assert!(!added.worktree_path.exists());
}

#[tokio::test]
async fn a_clean_folder_is_removed_without_a_confirm() {
    let repo = pushed_repo().await;
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let name = added
        .worktree_path
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();

    remove_leftover(&repo, &no_owner(), LeftoverKind::Folder, &name, false)
        .await
        .expect("clean removal");

    assert!(!added.worktree_path.exists());
    let listed = git_stdout(&repo, &["worktree", "list", "--porcelain"]).await;
    assert!(
        !listed.contains(&name),
        "git no longer records the removed worktree: {listed}"
    );
}

#[tokio::test]
async fn a_folder_outside_the_worktrees_root_is_refused_and_survives() {
    let repo = pushed_repo().await;
    let root = worktrees_root(&repo);
    tokio::fs::create_dir_all(&root).await.unwrap();
    let foreign = root.parent().unwrap().join("foreign-folder");
    tokio::fs::create_dir_all(&foreign).await.unwrap();
    tokio::fs::write(foreign.join("keep.txt"), b"mine")
        .await
        .unwrap();

    let escaped = remove_folder(&repo, "../foreign-folder").await;
    let rescanned = remove_leftover(
        &repo,
        &no_owner(),
        LeftoverKind::Folder,
        "../foreign-folder",
        true,
    )
    .await;

    assert!(
        escaped.is_err(),
        "the remover refuses a path above the root"
    );
    assert_eq!(code_of(rescanned), "not-leftover");
    assert!(foreign.join("keep.txt").exists());
}

#[tokio::test]
async fn a_branch_with_commits_no_remote_holds_needs_a_confirm_and_a_merged_one_does_not() {
    let repo = pushed_repo().await;
    run_git(&repo, &["branch", "calm-lynx", "main"]).await;
    run_git(&repo, &["branch", "swift-heron", "main"]).await;
    run_git(&repo, &["checkout", "-q", "swift-heron"]).await;
    tokio::fs::write(repo.join("extra.txt"), b"x")
        .await
        .unwrap();
    run_git(&repo, &["add", "."]).await;
    run_git(&repo, &["commit", "-q", "-m", "extra"]).await;
    run_git(&repo, &["checkout", "-q", "main"]).await;

    let refused = remove_leftover(
        &repo,
        &no_owner(),
        LeftoverKind::Branch,
        "swift-heron",
        false,
    )
    .await;
    assert_eq!(code_of(refused), CONFIRM_REQUIRED);
    remove_leftover(&repo, &no_owner(), LeftoverKind::Branch, "calm-lynx", false)
        .await
        .expect("merged branch removal");

    let branches = git_stdout(&repo, &["branch", "--list"]).await;
    assert!(branches.contains("swift-heron"));
    assert!(!branches.contains("calm-lynx"));
}

fn name_of(path: &Path) -> String {
    path.file_name().unwrap().to_string_lossy().into_owned()
}

#[tokio::test]
async fn a_name_outside_the_root_is_refused_with_the_containment_code_and_survives() {
    let repo = pushed_repo().await;
    let root = worktrees_root(&repo);
    tokio::fs::create_dir_all(&root).await.unwrap();
    let foreign = root.parent().unwrap().join("foreign-folder");
    tokio::fs::create_dir_all(&foreign).await.unwrap();
    tokio::fs::write(foreign.join("keep.txt"), b"mine")
        .await
        .unwrap();

    let relative = remove_folder(&repo, "../foreign-folder").await;
    let absolute = remove_folder(&repo, &foreign.to_string_lossy()).await;

    assert_eq!(code_of(relative), "worktree-failed");
    assert_eq!(code_of(absolute), "worktree-failed");
    assert!(foreign.join("keep.txt").exists());
}

#[cfg(windows)]
#[tokio::test]
async fn a_junction_inside_the_root_is_refused_and_its_target_survives() {
    let repo = pushed_repo().await;
    let root = worktrees_root(&repo);
    tokio::fs::create_dir_all(&root).await.unwrap();
    let target = root.parent().unwrap().join("junction-target");
    tokio::fs::create_dir_all(&target).await.unwrap();
    tokio::fs::write(target.join("keep.txt"), b"mine")
        .await
        .unwrap();
    let link = root.join("linked-folder");
    let made = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(&target)
        .output()
        .expect("run mklink");
    assert!(made.status.success(), "mklink failed: {made:?}");

    let refused = remove_folder(&repo, "linked-folder").await;

    assert_eq!(code_of(refused), "worktree-failed");
    assert!(target.join("keep.txt").exists());
}

#[tokio::test]
async fn the_root_goes_with_the_last_folder_and_survives_while_another_remains() {
    let repo = pushed_repo().await;
    let first =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("first worktree");
    let second =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("second worktree");

    remove_leftover(
        &repo,
        &no_owner(),
        LeftoverKind::Folder,
        &name_of(&first.worktree_path),
        false,
    )
    .await
    .expect("first removal");
    assert!(
        worktrees_root(&repo).is_dir(),
        "the second folder is still in it"
    );
    assert!(second.worktree_path.exists());

    remove_leftover(
        &repo,
        &no_owner(),
        LeftoverKind::Folder,
        &name_of(&second.worktree_path),
        false,
    )
    .await
    .expect("last removal");

    assert!(!worktrees_root(&repo).exists());
}

#[tokio::test]
async fn local_unpushed_commits_need_a_confirm() {
    let repo = pushed_repo().await;
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    tokio::fs::write(added.worktree_path.join("work.txt"), b"x")
        .await
        .unwrap();
    run_git(&added.worktree_path, &["add", "."]).await;
    run_git(&added.worktree_path, &["commit", "-q", "-m", "local only"]).await;

    let refused = remove_leftover(
        &repo,
        &no_owner(),
        LeftoverKind::Folder,
        &name_of(&added.worktree_path),
        false,
    )
    .await;

    assert_eq!(code_of(refused), CONFIRM_REQUIRED);
    assert!(added.worktree_path.join("work.txt").exists());
}

#[tokio::test]
async fn an_unregistered_non_empty_folder_needs_a_confirm() {
    let repo = pushed_repo().await;
    let folder = worktrees_root(&repo).join("quiet-owl");
    tokio::fs::create_dir_all(&folder).await.unwrap();
    tokio::fs::write(folder.join("notes.txt"), b"mine")
        .await
        .unwrap();

    let refused =
        remove_leftover(&repo, &no_owner(), LeftoverKind::Folder, "quiet-owl", false).await;

    assert_eq!(code_of(refused), CONFIRM_REQUIRED);
    assert!(folder.join("notes.txt").exists());
}

#[tokio::test]
async fn a_folder_a_session_took_while_the_work_was_checked_is_refused_and_survives() {
    let repo = pushed_repo().await;
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let owner = Owned {
        paths: vec![added.worktree_path.to_string_lossy().into_owned()],
        branches: vec![added.branch.clone()],
    };

    confirm_gate(
        &repo,
        &no_owner(),
        LeftoverKind::Folder,
        &name_of(&added.worktree_path),
        true,
    )
    .await
    .expect("unowned when checked");
    let refused = remove_checked(
        &repo,
        &owner,
        LeftoverKind::Folder,
        &name_of(&added.worktree_path),
    )
    .await;

    assert_eq!(code_of(refused), "not-leftover");
    assert!(added.worktree_path.exists());
}

#[tokio::test]
async fn a_folder_with_a_live_create_or_delete_is_refused_and_survives() {
    let repo = pushed_repo().await;
    let added =
        add_worktree_with_generated_name(&repo, "main", crate::git::repo_trust::RepoTrust::Trusted)
            .await
            .expect("create worktree");
    let name = name_of(&added.worktree_path);
    let _held = crate::git::worktree_in_flight::begin(&repo, &name);

    let refused = remove_leftover(&repo, &no_owner(), LeftoverKind::Folder, &name, true).await;

    assert_eq!(code_of(refused), "not-leftover");
    assert!(added.worktree_path.exists());
}
