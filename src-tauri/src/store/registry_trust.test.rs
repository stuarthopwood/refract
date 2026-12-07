use serde_json::json;

use super::super::*;
use crate::git::repo_trust::RepoTrust;

fn repository(id: &str, trusted: bool) -> Repository {
    serde_json::from_value(json!({
        "id": id, "path": "C:/repos/p", "name": "p", "defaultBranch": "main",
        "addedAt": "2026-01-01T00:00:00.000Z", "trusted": trusted,
    }))
    .unwrap()
}

fn session(repository_id: &str, branch_untrusted: bool) -> Session {
    serde_json::from_value(json!({
        "id": "s1", "repositoryId": repository_id, "name": "n", "branch": "b", "baseBranch": "main",
        "worktreePath": "C:/wt/b", "sessionDir": null, "currentConversation": null,
        "lastMessageCount": null, "createdAt": "x", "lastActivityAt": "x",
        "archivedAt": null, "branchUntrusted": branch_untrusted,
    }))
    .unwrap()
}

#[test]
fn a_project_the_developer_did_not_trust_never_loads_its_config() {
    let repos = [repository("r1", false)];
    assert!(!session("r1", false).loads_project_config(&repos));
}

#[test]
fn a_registry_row_without_the_flag_reads_as_untrusted() {
    let row: Repository = serde_json::from_value(json!({
        "id": "r", "path": "p", "name": "p", "defaultBranch": "main", "addedAt": "x",
    }))
    .unwrap();
    assert!(!row.trusted);
}

#[test]
fn a_trusted_project_loads_its_config() {
    let repos = [repository("r1", true)];
    assert!(session("r1", false).loads_project_config(&repos));
}

#[test]
fn a_fork_branch_never_loads_its_config_even_in_a_trusted_project() {
    let repos = [repository("r1", true)];
    assert!(!session("r1", true).loads_project_config(&repos));
}

#[test]
fn a_session_whose_project_is_missing_is_untrusted() {
    assert!(!session("gone", false).loads_project_config(&[repository("r1", true)]));
}

#[tokio::test]
async fn the_trust_decision_persists_and_unknown_projects_are_refused() {
    let dir = crate::test_scratch::path(format!("registry-trust-{}", uuid::Uuid::new_v4()));
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store.add_repository(repository("r1", false)).await.unwrap();

    let updated = store.update_repository_trusted("r1", true).await.unwrap();

    assert!(updated.trusted);
    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert!(reopened.get_repository("r1").unwrap().trusted);
    assert!(store.update_repository_trusted("nope", true).await.is_err());
}

#[test]
fn the_git_decision_is_trusted_only_for_a_trusted_project_and_not_a_fork_branch() {
    assert_eq!(repository("r", true).repo_trust(false), RepoTrust::Trusted);
    assert_eq!(repository("r", true).repo_trust(true), RepoTrust::Untrusted);
    assert_eq!(
        repository("r", false).repo_trust(false),
        RepoTrust::Untrusted
    );
    assert_eq!(
        repository("r", false).repo_trust(true),
        RepoTrust::Untrusted
    );
}

#[test]
fn an_untrusted_project_still_writes_the_flag_so_a_reader_never_guesses() {
    let written = serde_json::to_value(repository("r", false)).unwrap();

    assert_eq!(written["trusted"], json!(false));
    assert_eq!(
        serde_json::to_value(repository("r", true)).unwrap()["trusted"],
        json!(true)
    );
}

#[test]
fn the_session_git_decision_follows_whether_its_project_config_loads() {
    let repos = [repository("r1", true), repository("r2", false)];

    assert_eq!(
        session("r1", false).project_trust(&repos),
        RepoTrust::Trusted
    );
    assert_eq!(
        session("r1", true).project_trust(&repos),
        RepoTrust::Untrusted
    );
    assert_eq!(
        session("r2", false).project_trust(&repos),
        RepoTrust::Untrusted
    );
    assert_eq!(
        session("gone", false).project_trust(&repos),
        RepoTrust::Untrusted
    );
}
